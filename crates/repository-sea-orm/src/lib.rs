// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD

#![doc = include_str!("../README.md")]

use ever_module_context::{ActorKind, ExecutionContext};
use sea_orm::sea_query::{Alias, Condition, Expr, ExprTrait, Query};
use sea_orm::{
    ConnectionTrait, DatabaseConnection, DatabaseTransaction, DbBackend, DbErr, TransactionTrait,
};
use std::collections::{BTreeMap, BTreeSet};
use std::fmt;
use std::sync::Arc;
use tokio::sync::Mutex;

#[derive(Debug)]
pub enum Error {
    InvalidMapping,
    InvalidFields,
    MissingOrganization,
    WrongHost,
    OutsideScope,
    NestedTransaction,
    Aborted,
    Forbidden,
    Database(DbErr),
}

impl fmt::Display for Error {
    fn fmt(&self, out: &mut fmt::Formatter<'_>) -> fmt::Result {
        out.write_str(match self {
            Self::InvalidMapping => "invalid table declaration",
            Self::InvalidFields => "unmapped, repeated or missing field",
            Self::MissingOrganization => "organization required",
            Self::WrongHost => "binding belongs to another host",
            Self::OutsideScope => "row outside the authenticated scope",
            Self::NestedTransaction => "pass the current unit to nested work",
            Self::Aborted => "transaction marked for rollback",
            Self::Forbidden => "writing an installation row needs a service or system actor with scope:global:write",
            Self::Database(_) => "database operation failed",
        })
    }
}
impl std::error::Error for Error {
    fn source(&self) -> Option<&(dyn std::error::Error + 'static)> {
        if let Self::Database(error) = self {
            Some(error)
        } else {
            None
        }
    }
}
impl From<DbErr> for Error {
    fn from(error: DbErr) -> Self {
        Self::Database(error)
    }
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Scope {
    /// The weakest rung: a row that belongs to no tenant. Its `tenantId` and `organizationId` columns exist
    /// and are nullable, and this binding states both absent. `scope:global:write` is needed to write one.
    Global,
    Tenant,
    Organization,
}

/// The named host authorization for the `global` rung, spelled exactly as the TypeScript kit spells it
/// (`@ever-co/nestjs-tenancy`, `GLOBAL_WRITE_PERMISSION`).
pub const GLOBAL_WRITE_PERMISSION: &str = "scope:global:write";

/// Trusted declaration for one table and the rung its rows sit at.
#[derive(Clone)]
pub struct Binding {
    owner: Arc<Mutex<()>>,
    table: String,
    scope: Scope,
    fields: BTreeSet<String>,
}

/// Only an append operation is exposed for this binding.
#[derive(Clone)]
pub struct Outbox(Binding);

/// A declared absence is a `None`, so a rung row can be read and compared without a sentinel value.
pub type Row = BTreeMap<String, Option<String>>;
pub type Fields<'a> = &'a [(&'a str, &'a str)];

/// A rung below the binding's is written as NULL, never left to a column default. Only the `global` rung
/// needs an authorization; a tenant or organization row carries the authenticated context's own scope.
fn writable(scope: Scope, context: &ExecutionContext) -> Result<(), Error> {
    if scope != Scope::Global {
        return Ok(());
    }
    let privileged = matches!(
        context.actor().kind(),
        ActorKind::Service | ActorKind::System
    ) && context
        .permissions()
        .iter()
        .any(|key| key == GLOBAL_WRITE_PERMISSION);
    if privileged {
        Ok(())
    } else {
        Err(Error::Forbidden)
    }
}

#[derive(Clone)]
pub struct Host {
    db: DatabaseConnection,
    gate: Arc<Mutex<()>>,
}
tokio::task_local! { static IN_TRANSACTION: (); }

fn valid_name(name: &str) -> bool {
    name.len() <= 63
        && name.as_bytes().first().is_some_and(u8::is_ascii_alphabetic)
        && name.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_')
}

impl Host {
    /// Construct once per pool. Clones share a SQLite admission queue and binding identity.
    #[must_use]
    pub fn new(db: DatabaseConnection) -> Self {
        Self {
            db,
            gate: Arc::new(Mutex::new(())),
        }
    }

    /// The scope and id columns are implicit and cannot be supplied as application fields.
    pub fn bind(&self, table: &str, scope: Scope, fields: &[&str]) -> Result<Binding, Error> {
        let mut names = BTreeSet::from([
            "id".to_owned(),
            "tenantid".to_owned(),
            "organizationid".to_owned(),
        ]);
        if !valid_name(table)
            || fields.is_empty()
            || fields
                .iter()
                .any(|name| !valid_name(name) || !names.insert(name.to_ascii_lowercase()))
        {
            return Err(Error::InvalidMapping);
        }
        Ok(Binding {
            owner: self.gate.clone(),
            table: table.into(),
            scope,
            fields: fields.iter().map(|name| (*name).to_owned()).collect(),
        })
    }

    pub fn bind_outbox(&self, table: &str, scope: Scope) -> Result<Outbox, Error> {
        self.bind(table, scope, &["body"]).map(Outbox)
    }

    /// A failed or cancelled operation marks the whole transaction for rollback.
    pub async fn transaction<T>(
        &self,
        context: &ExecutionContext,
        work: impl AsyncFnOnce(&mut Unit<'_>) -> Result<T, Error>,
    ) -> Result<T, Error> {
        if IN_TRANSACTION.try_with(|_| ()).is_ok() {
            return Err(Error::NestedTransaction);
        }
        IN_TRANSACTION
            .scope((), async {
                let _guard = if self.db.get_database_backend() == DbBackend::Sqlite {
                    Some(self.gate.lock().await)
                } else {
                    None
                };
                let tx = self.db.begin().await?;
                let mut unit = Unit {
                    tx: &tx,
                    gate: &self.gate,
                    context,
                    failed: false,
                };
                let result = work(&mut unit).await;
                match result {
                    Ok(value) if !unit.failed => {
                        tx.commit().await?;
                        Ok(value)
                    }
                    other => {
                        tx.rollback().await?;
                        Err(other.err().unwrap_or(Error::Aborted))
                    }
                }
            })
            .await
    }
}

pub struct Unit<'a> {
    tx: &'a DatabaseTransaction,
    gate: &'a Arc<Mutex<()>>,
    context: &'a ExecutionContext,
    failed: bool,
}

impl Unit<'_> {
    #[must_use]
    pub fn context(&self) -> &ExecutionContext {
        self.context
    }

    // Mark first. Dropping an in-flight future cannot leave the unit committable.
    fn start(&mut self, binding: &Binding) -> Result<Row, Error> {
        if std::mem::replace(&mut self.failed, true) {
            return Err(Error::Aborted);
        }
        if !Arc::ptr_eq(self.gate, &binding.owner) {
            return Err(Error::WrongHost);
        }
        let mut scope = Row::new();
        match binding.scope {
            Scope::Global => {
                scope.insert("tenantId".to_owned(), None);
                scope.insert("organizationId".to_owned(), None);
            }
            Scope::Tenant => {
                scope.insert(
                    "tenantId".to_owned(),
                    Some(self.context.tenant_id().to_owned()),
                );
            }
            Scope::Organization => {
                scope.insert(
                    "tenantId".to_owned(),
                    Some(self.context.tenant_id().to_owned()),
                );
                scope.insert(
                    "organizationId".to_owned(),
                    Some(
                        self.context
                            .require_organization()
                            .map_err(|_| Error::MissingOrganization)?
                            .to_owned(),
                    ),
                );
            }
        }
        Ok(scope)
    }

    pub async fn find(
        &mut self,
        binding: &Binding,
        branches: &[Fields<'_>],
    ) -> Result<Vec<Row>, Error> {
        let scope = self.start(binding)?;
        let columns: Vec<_> = scope
            .keys()
            .chain(&binding.fields)
            .map(String::as_str)
            .chain(["id"])
            .collect();
        let mut query = Query::select();
        query
            .columns(columns.iter().map(|name| Alias::new(*name)))
            .from(Alias::new(&binding.table))
            .cond_where(binding.predicate(&scope, branches, false)?);
        let mut rows = Vec::new();
        for record in self.tx.query_all(&query).await? {
            let mut row = Row::new();
            for name in &columns {
                row.insert((*name).into(), record.try_get("", name)?);
            }
            // A declared absence is only satisfied by an actual NULL: a row that carries a tenant is a
            // different rung, and returning it would be the leak the whole ladder exists to prevent.
            if scope
                .iter()
                .any(|(key, value)| row.get(key).and_then(Option::as_ref) != value.as_ref())
            {
                return Err(Error::OutsideScope);
            }
            rows.push(row);
        }
        self.failed = false;
        Ok(rows)
    }

    pub async fn insert(
        &mut self,
        binding: &Binding,
        id: &str,
        values: Fields<'_>,
    ) -> Result<(), Error> {
        writable(binding.scope, self.context)?;
        let mut row = self.start(binding)?;
        if id.is_empty() {
            return Err(Error::InvalidFields);
        }
        // The primary key is never a rung: `Row` holds `Option<String>` so a scope column can state absence,
        // and only the scope columns may hold None.
        row.insert("id".to_owned(), Some(id.to_owned()));
        row.extend(binding.values(values, false)?);
        let mut query = Query::insert();
        query
            .into_table(Alias::new(&binding.table))
            .columns(row.keys().map(Alias::new))
            .values(row.into_values().map(Expr::val))
            .map_err(|_| Error::InvalidFields)?;
        self.tx.execute(&query).await?;
        self.failed = false;
        Ok(())
    }

    pub async fn enqueue(
        &mut self,
        outbox: &Outbox,
        event_id: &str,
        body: &str,
    ) -> Result<(), Error> {
        self.insert(&outbox.0, event_id, &[("body", body)]).await
    }

    pub async fn update(
        &mut self,
        binding: &Binding,
        branches: &[Fields<'_>],
        values: Fields<'_>,
    ) -> Result<u64, Error> {
        writable(binding.scope, self.context)?;
        let scope = self.start(binding)?;
        let mut query = Query::update();
        query
            .table(Alias::new(&binding.table))
            .cond_where(binding.predicate(&scope, branches, true)?);
        for (key, value) in binding.values(values, false)? {
            query.value(Alias::new(key), value);
        }
        let count = self.tx.execute(&query).await?.rows_affected();
        self.failed = false;
        Ok(count)
    }

    pub async fn remove(
        &mut self,
        binding: &Binding,
        branches: &[Fields<'_>],
    ) -> Result<u64, Error> {
        writable(binding.scope, self.context)?;
        let scope = self.start(binding)?;
        let mut query = Query::delete();
        query
            .from_table(Alias::new(&binding.table))
            .cond_where(binding.predicate(&scope, branches, true)?);
        let count = self.tx.execute(&query).await?.rows_affected();
        self.failed = false;
        Ok(count)
    }
}

impl Binding {
    fn values(&self, input: Fields<'_>, filter: bool) -> Result<Row, Error> {
        if input.is_empty() && !filter {
            return Err(Error::InvalidFields);
        }
        let mut row = Row::new();
        for &(name, value) in input {
            let id = filter && name == "id" && !value.is_empty();
            if !(id || self.fields.contains(name))
                || row.insert(name.into(), Some(value.into())).is_some()
            {
                return Err(Error::InvalidFields);
            }
        }
        Ok(row)
    }

    fn predicate(
        &self,
        scope: &Row,
        branches: &[Fields<'_>],
        writing: bool,
    ) -> Result<Condition, Error> {
        if branches.is_empty() {
            return Err(Error::InvalidFields);
        }
        let mut any = Condition::any();
        for branch in branches {
            let fields = self.values(branch, true)?;
            if writing && !fields.contains_key("id") {
                return Err(Error::InvalidFields);
            }
            let mut all = Condition::all();
            // The scope part of the conjunction is `IS NULL` wherever the rung declares an absence; a field
            // value is always a bound parameter, never interpolated.
            for (name, value) in scope.iter().chain(&fields) {
                all = match value {
                    Some(text) => all.add(Expr::col(Alias::new(name)).eq(text.clone())),
                    None => all.add(Expr::col(Alias::new(name)).is_null()),
                };
            }
            any = any.add(all);
        }
        Ok(any)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use ever_module_context::{ActorInput, ContextError, ContextInput};

    fn binding(scope: Scope) -> Binding {
        Binding {
            owner: Arc::new(Mutex::new(())),
            table: "catalog".to_owned(),
            scope,
            fields: ["body"].iter().map(|name| (*name).to_owned()).collect(),
        }
    }

    fn select(scope: &Row, declared: &Binding) -> Result<String, Error> {
        let mut query = Query::select();
        query
            .columns(["id", "tenantId", "organizationId", "body"])
            .from(Alias::new(&declared.table))
            .cond_where(declared.predicate(scope, &[&[]], false)?);
        Ok(query.to_string(sea_orm::sea_query::SqliteQueryBuilder))
    }

    fn context(kind: &str, permissions: &[&str]) -> Result<ExecutionContext, ContextError> {
        ExecutionContext::try_from(ContextInput {
            actor: ActorInput {
                id: "probe".to_owned(),
                kind: kind.to_owned(),
            },
            tenant_id: "t0".to_owned(),
            organization_id: None,
            permissions: permissions.iter().map(|key| (*key).to_owned()).collect(),
            locale: "en".to_owned(),
            correlation_id: "probe".to_owned(),
        })
    }

    #[test]
    fn a_global_read_states_both_scope_columns_absent() -> Result<(), Error> {
        let scope = Row::from([
            ("tenantId".to_owned(), None),
            ("organizationId".to_owned(), None),
        ]);
        let sql = select(&scope, &binding(Scope::Global))?;
        assert!(sql.contains(r#""tenantId" IS NULL"#), "{sql}");
        assert!(sql.contains(r#""organizationId" IS NULL"#), "{sql}");
        assert!(!sql.contains(r#""tenantId" ="#), "{sql}");
        Ok(())
    }

    #[test]
    fn a_tenant_read_still_states_the_tenant_it_names() -> Result<(), Error> {
        let scope = Row::from([("tenantId".to_owned(), Some("t0".to_owned()))]);
        let sql = select(&scope, &binding(Scope::Tenant))?;
        // The renderer inlines the value; what matters is that the rung is stated equal, never absent.
        assert!(sql.contains(r#""tenantId" = 't0'"#), "{sql}");
        assert!(!sql.contains("IS NULL"), "{sql}");
        Ok(())
    }

    #[test]
    fn only_a_privileged_actor_writes_an_installation_row() -> Result<(), Box<dyn std::error::Error>>
    {
        let user = context("user", &[])?;
        let service = context("service", &[])?;
        let granted = context("service", &[GLOBAL_WRITE_PERMISSION])?;
        assert!(matches!(
            writable(Scope::Global, &user),
            Err(Error::Forbidden)
        ));
        assert!(matches!(
            writable(Scope::Global, &service),
            Err(Error::Forbidden)
        ));
        assert!(matches!(writable(Scope::Global, &granted), Ok(())));
        // The gate is the global rung's, not a tax on every write.
        assert!(matches!(writable(Scope::Tenant, &user), Ok(())));
        assert!(matches!(writable(Scope::Organization, &user), Ok(())));
        Ok(())
    }

    #[test]
    fn a_declared_absence_is_a_distinct_value_from_an_empty_string() -> Result<(), Error> {
        let absent = Row::from([("tenantId".to_owned(), None)]);
        let empty = Row::from([("tenantId".to_owned(), Some(String::new()))]);
        let declared = binding(Scope::Tenant);
        assert!(select(&absent, &declared)?.contains(r#""tenantId" IS NULL"#));
        // An empty string is a value the caller wrote; a declared absence is a different predicate.
        assert!(select(&empty, &declared)?.contains(r#""tenantId" = ''"#));
        Ok(())
    }
}
