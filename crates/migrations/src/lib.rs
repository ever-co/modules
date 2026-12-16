// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD

#![doc = include_str!("../README.md")]

use std::collections::BTreeSet;
use std::fmt;
use std::future::Future;

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum MigrationError {
    UnsupportedDriver,
    InvalidIdentifier,
    InvalidRecord,
    DuplicateId,
    HistoryMismatch { position: usize },
    UnexpectedCommit,
    Host,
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

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct MigrationRecord {
    id: String,
    owner: String,
    timestamp: u64,
    checksum: String,
}

impl MigrationRecord {
    pub fn new(
        id: &str,
        owner: &str,
        timestamp: u64,
        checksum: &str,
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
        let valid_digest = checksum.len() == 64
            && checksum
                .bytes()
                .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b));
        if !valid_id
            || !valid_owner
            || !(1..=9_007_199_254_740_991).contains(&timestamp)
            || !valid_digest
        {
            return Err(MigrationError::InvalidRecord);
        }
        Ok(Self {
            id: id.into(),
            owner: owner.into(),
            timestamp,
            checksum: checksum.into(),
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
}

fn unique(records: &[MigrationRecord]) -> Result<(), MigrationError> {
    let mut ids = BTreeSet::new();
    if records.iter().any(|r| !ids.insert(r.id())) {
        return Err(MigrationError::DuplicateId);
    }
    Ok(())
}

fn ordered(records: &[MigrationRecord]) -> Result<Vec<MigrationRecord>, MigrationError> {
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
    let mut plan = ordered(records)?;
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
