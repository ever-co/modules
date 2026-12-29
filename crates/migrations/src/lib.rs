// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD

#![doc = include_str!("../README.md")]

use std::collections::{BTreeMap, BTreeSet};
use std::fmt;
use std::future::Future;

mod inputs;
pub use inputs::{
    MigrationInputError, MigrationInputFile, MigrationInputs, verify_migration_inputs,
};

#[derive(Clone, Debug, Eq, PartialEq)]
pub enum MigrationError {
    UnsupportedDriver,
    InvalidIdentifier,
    InvalidRecord,
    DuplicateId,
    HistoryMismatch {
        position: usize,
    },
    UnexpectedCommit,
    Host,
    /// A record claims no table, so no release can say who owns what it changes.
    MissingTableClaim {
        id: String,
    },
    /// Two records give one table to two different owners.
    TableConflict {
        id: String,
        table: String,
        owner: String,
    },
    /// A record declares no mutation budget.
    MissingBudget {
        id: String,
    },
    /// A declared budget is outside `1` to `9007199254740991`.
    InvalidBudget {
        id: String,
    },
}

impl fmt::Display for MigrationError {
    fn fmt(&self, out: &mut fmt::Formatter<'_>) -> fmt::Result {
        out.write_str(match self {
            Self::UnsupportedDriver => "unsupported migration driver",
            Self::InvalidIdentifier => "invalid SQL identifier",
            Self::InvalidRecord => "invalid migration descriptor",
            Self::DuplicateId => "duplicate migration id",
            Self::HistoryMismatch { position } => {
                return write!(out, "migration history mismatch at position {position}");
            }
            Self::UnexpectedCommit => "expected exactly one committed migration",
            Self::Host => "migration host failed",
            Self::MissingTableClaim { id } => {
                return write!(out, "migration {id} claims no table");
            }
            Self::TableConflict { id, table, owner } => {
                return write!(
                    out,
                    "migration {id} claims {table}, already owned by {owner}"
                );
            }
            Self::MissingBudget { id } => return write!(out, "migration {id} declares no budget"),
            Self::InvalidBudget { id } => {
                return write!(out, "migration {id} declares a bad budget");
            }
        })
    }
}
impl std::error::Error for MigrationError {}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum MigrationDialect {
    Postgres,
    MySql,
    Sqlite,
}

pub fn migration_dialect(driver: &str) -> Result<MigrationDialect, MigrationError> {
    match driver {
        "postgres" | "postgresql" => Ok(MigrationDialect::Postgres),
        "mysql" | "mariadb" => Ok(MigrationDialect::MySql),
        "sqlite" | "better-sqlite3" => Ok(MigrationDialect::Sqlite),
        _ => Err(MigrationError::UnsupportedDriver),
    }
}

/// Quote a single name. Schema and table identifiers must be passed separately.
pub fn quote_identifier_for(driver: &str, name: &str) -> Result<String, MigrationError> {
    let mark = if migration_dialect(driver)? == MigrationDialect::MySql {
        '\u{60}'
    } else {
        '"'
    };
    let trim = |c: char| c == '\u{feff}' || (c.is_whitespace() && c != '\u{85}');
    if name.is_empty()
        || name.trim_matches(trim) != name
        || name.bytes().any(|b| b == b'.' || b.is_ascii_control())
    {
        return Err(MigrationError::InvalidIdentifier);
    }
    let quoted = name.replace(mark, &format!("{mark}{mark}"));
    Ok(format!("{mark}{quoted}{mark}"))
}

/// The table owners implied by a set of descriptors. A read-only view, never a second list: it is
/// built from the claims in `MigrationRecord` each time, so the descriptors stay the only source.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct MigrationLedger {
    owners: BTreeMap<String, String>,
}

impl MigrationLedger {
    /// Which owner a table belongs to, if any.
    #[must_use]
    pub fn owner_of_table(&self, table: &str) -> Option<&str> {
        self.owners.get(table).map(String::as_str)
    }
    /// Every table one owner claims, sorted.
    #[must_use]
    pub fn tables_of(&self, owner: &str) -> Vec<String> {
        self.owners
            .iter()
            .filter(|(_, known)| known.as_str() == owner)
            .map(|(table, _)| table.clone())
            .collect()
    }
    /// The operator view: one line per table and its owner.
    #[must_use]
    pub fn report(&self) -> String {
        self.owners
            .iter()
            .map(|(table, owner)| format!("{table} {owner}\n"))
            .collect()
    }
}

/// Derive the table owners a release declares, refusing a table handed to two owners.
pub fn migration_ledger(records: &[MigrationRecord]) -> Result<MigrationLedger, MigrationError> {
    let mut owners: BTreeMap<String, String> = BTreeMap::new();
    for record in records {
        for table in &record.tables {
            if let Some(owner) = owners.get(table) {
                if owner != &record.owner {
                    return Err(MigrationError::TableConflict {
                        id: record.id.clone(),
                        table: table.clone(),
                        owner: owner.clone(),
                    });
                }
            } else {
                owners.insert(table.clone(), record.owner.clone());
            }
        }
    }
    Ok(MigrationLedger { owners })
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct MigrationRecord {
    id: String,
    owner: String,
    timestamp: u64,
    checksum: String,
    tables: Vec<String>,
    budget: u64,
}

fn valid_digest(checksum: &str) -> bool {
    checksum.len() == 64
        && checksum
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

impl MigrationRecord {
    ///
    /// `tables` is the claim: every table this migration touches, and therefore every table its
    /// `owner` owns. `budget` is what it may mutate, in rows; `None` is refused rather than filled
    /// in from a global default. Both are checked by [`migration_ledger`] before `plan_migrations`
    /// or `run_migrations` does anything else, so a migration that reaches into another product's
    /// table stops the release instead of being found later by an operator.
    pub fn new(
        id: &str,
        owner: &str,
        timestamp: u64,
        checksum: &str,
        tables: &[&str],
        budget: Option<u64>,
    ) -> Result<Self, MigrationError> {
        let valid_id = id.as_bytes().first().is_some_and(u8::is_ascii_alphanumeric)
            && id
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b));
        let valid_owner = owner.as_bytes().first().is_some_and(u8::is_ascii_lowercase)
            && owner.split('-').all(|part| {
                !part.is_empty()
                    && part
                        .bytes()
                        .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit())
            });
        if !valid_id
            || !valid_owner
            || !(1..=9_007_199_254_740_991).contains(&timestamp)
            || !valid_digest(checksum)
        {
            return Err(MigrationError::InvalidRecord);
        }
        let Some(budget) = budget else {
            return Err(MigrationError::MissingBudget { id: id.into() });
        };
        if !(1..=9_007_199_254_740_991).contains(&budget) {
            return Err(MigrationError::InvalidBudget { id: id.into() });
        }
        let mut claimed = Vec::with_capacity(tables.len());
        for table in tables {
            if !valid_identifier(table) {
                return Err(MigrationError::InvalidIdentifier);
            }
            claimed.push((*table).into());
        }
        claimed.sort();
        claimed.dedup();
        if claimed.is_empty() {
            return Err(MigrationError::MissingTableClaim { id: id.into() });
        }
        Ok(Self {
            id: id.into(),
            owner: owner.into(),
            timestamp,
            checksum: checksum.into(),
            tables: claimed,
            budget,
        })
    }
    #[must_use]
    pub fn id(&self) -> &str {
        &self.id
    }
    #[must_use]
    pub fn owner(&self) -> &str {
        &self.owner
    }
    #[must_use]
    pub fn timestamp(&self) -> u64 {
        self.timestamp
    }
    #[must_use]
    pub fn checksum(&self) -> &str {
        &self.checksum
    }
    /// The tables this migration claims for its owner, sorted.
    #[must_use]
    pub fn tables(&self) -> &[String] {
        &self.tables
    }
    /// The row mutations this migration declared it may use.
    #[must_use]
    pub const fn budget(&self) -> u64 {
        self.budget
    }
}

fn valid_identifier(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 63
        && name.trim_matches(|c: char| c == '\u{feff}' || (c.is_whitespace() && c != '\u{85}'))
            == name
        && !name.bytes().any(|b| b == b'.' || b.is_ascii_control())
}

fn unique(records: &[MigrationRecord]) -> Result<(), MigrationError> {
    let mut ids = BTreeSet::new();
    if records.iter().any(|r| !ids.insert(r.id())) {
        return Err(MigrationError::DuplicateId);
    }
    Ok(())
}

fn ordered(records: &[MigrationRecord]) -> Result<Vec<MigrationRecord>, MigrationError> {
    migration_ledger(records)?;
    unique(records)?;
    let mut sorted = records.to_vec();
    sorted.sort_unstable_by(|a, b| a.timestamp.cmp(&b.timestamp).then_with(|| a.id.cmp(&b.id)));
    Ok(sorted)
}

fn verified_prefix(
    plan: &[MigrationRecord],
    history: &[MigrationRecord],
) -> Result<usize, MigrationError> {
    unique(history)?;
    for (index, entry) in history.iter().enumerate() {
        if plan.get(index) != Some(entry) {
            return Err(MigrationError::HistoryMismatch {
                position: index + 1,
            });
        }
    }
    Ok(history.len())
}

/// Validate actual commit order. Only release descriptors are sorted.
pub fn plan_migrations(
    records: &[MigrationRecord],
    history: &[MigrationRecord],
) -> Result<Vec<MigrationRecord>, MigrationError> {
    let mut plan = ordered(records)?;
    let start = verified_prefix(&plan, history)?;
    Ok(plan.split_off(start))
}

/// A host-owned exclusive lease. Drop must safely release or retire the connection on cancellation.
pub trait MigrationSession: Send {
    fn applied(
        &mut self,
    ) -> impl Future<Output = Result<Vec<MigrationRecord>, MigrationError>> + Send;
    /// Resolve the reviewed implementation by ID, verify the bytes and persist the record on success.
    fn apply_and_record(
        &mut self,
        record: &MigrationRecord,
    ) -> impl Future<Output = Result<(), MigrationError>> + Send;
}

pub trait MigrationHost: Send {
    type Session<'a>: MigrationSession
    where
        Self: 'a;
    fn acquire(&mut self)
    -> impl Future<Output = Result<Self::Session<'_>, MigrationError>> + Send;
}

/// Release operators only. One exclusive lease spans the initial read and every verification.
pub async fn run_migrations(
    host: &mut impl MigrationHost,
    records: &[MigrationRecord],
) -> Result<Vec<MigrationRecord>, MigrationError> {
    execute_plan(host, ordered(records)?).await
}

/// Report whether a checked run stopped before acquisition or in the locked runner.
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum MigrationRunError {
    Preflight(MigrationInputError),
    Execution(MigrationError),
}

impl fmt::Display for MigrationRunError {
    fn fmt(&self, out: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Preflight(error) => write!(out, "migration preflight failed: {error}"),
            Self::Execution(error) => write!(out, "migration execution failed: {error}"),
        }
    }
}

impl std::error::Error for MigrationRunError {
    fn source(&self) -> Option<&(dyn std::error::Error + 'static)> {
        match self {
            Self::Preflight(error) => Some(error),
            Self::Execution(error) => Some(error),
        }
    }
}

/// Check every input before acquiring the lease, then run that same plan from immutable staging.
pub async fn run_verified_migrations(
    host: &mut impl MigrationHost,
    records: &[MigrationRecord],
    reviewed: &[MigrationInputs],
    staged: &[MigrationInputs],
) -> Result<Vec<MigrationRecord>, MigrationRunError> {
    let plan =
        inputs::verified_plan(records, reviewed, staged).map_err(MigrationRunError::Preflight)?;
    execute_plan(host, plan)
        .await
        .map_err(MigrationRunError::Execution)
}

async fn execute_plan(
    host: &mut impl MigrationHost,
    mut plan: Vec<MigrationRecord>,
) -> Result<Vec<MigrationRecord>, MigrationError> {
    let mut lease = host.acquire().await?;
    let start = verified_prefix(&plan, &lease.applied().await?)?;
    for (index, record) in plan.iter().enumerate().skip(start) {
        lease.apply_and_record(record).await?;
        if verified_prefix(&plan, &lease.applied().await?)? != index + 1 {
            return Err(MigrationError::UnexpectedCommit);
        }
    }
    Ok(plan.split_off(start))
}
