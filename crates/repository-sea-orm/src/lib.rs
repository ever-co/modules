// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD

#![doc = include_str!("../README.md")]

use ever_module_context::ExecutionContext;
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
    Tenant,
    Organization,
}

/// Trusted declaration for a table with non-null text columns.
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

pub type Row = BTreeMap<String, String>;
pub type Fields<'a> = &'a [(&'a str, &'a str)];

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
        let mut scope = Row::from([("tenantId".into(), self.context.tenant_id().into())]);
        if binding.scope == Scope::Organization {
            scope.insert(
                "organizationId".into(),
                self.context
                    .require_organization()
                    .map_err(|_| Error::MissingOrganization)?
                    .into(),
            );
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
            if scope.iter().any(|(key, value)| row.get(key) != Some(value)) {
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
        let mut row = self.start(binding)?;
        if id.is_empty() {
            return Err(Error::InvalidFields);
        }
        row.insert("id".into(), id.into());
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
                || row.insert(name.into(), value.into()).is_some()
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
            for (name, value) in scope.iter().chain(&fields) {
                all = all.add(Expr::col(Alias::new(name)).eq(value.clone()));
            }
            any = any.add(all);
        }
        Ok(any)
    }
}
