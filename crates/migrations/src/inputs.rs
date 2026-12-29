// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD

use crate::{MigrationError, MigrationRecord, ordered, valid_digest};
use std::collections::BTreeMap;
use std::fmt;

/// One relative path and the lowercase SHA-256 digest of its raw bytes.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct MigrationInputFile {
    pub path: String,
    pub checksum: String,
}

/// The entry and all resolved code and data files for one migration.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct MigrationInputs {
    pub id: String,
    /// Relative path of the file whose digest appears in the historical record.
    pub entry: String,
    pub files: Vec<MigrationInputFile>,
}

/// Failure to verify a release before loading its migration code.
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum MigrationInputError {
    Plan(MigrationError),
    InvalidSet,
    InvalidFiles { id: String },
    Mismatch { id: String },
}

impl fmt::Display for MigrationInputError {
    fn fmt(&self, out: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Plan(error) => error.fmt(out),
            Self::InvalidSet => out.write_str("expected one input set per migration"),
            Self::InvalidFiles { id } => write!(out, "invalid input files for migration {id}"),
            Self::Mismatch { id } => write!(out, "migration input mismatch for {id}"),
        }
    }
}

impl std::error::Error for MigrationInputError {
    fn source(&self) -> Option<&(dyn std::error::Error + 'static)> {
        match self {
            Self::Plan(error) => Some(error),
            _ => None,
        }
    }
}

fn index(
    groups: &[MigrationInputs],
) -> Result<BTreeMap<&str, &MigrationInputs>, MigrationInputError> {
    let mut by_id = BTreeMap::new();
    for group in groups {
        if by_id.insert(group.id.as_str(), group).is_some() {
            return Err(MigrationInputError::InvalidSet);
        }
    }
    Ok(by_id)
}

fn files<'a>(
    record: &MigrationRecord,
    group: &'a MigrationInputs,
) -> Result<BTreeMap<&'a str, &'a str>, MigrationInputError> {
    let invalid = || MigrationInputError::InvalidFiles {
        id: record.id().to_owned(),
    };
    let mut values = BTreeMap::new();
    for file in &group.files {
        let path = file.path.as_str();
        if path
            .bytes()
            .any(|b| b.is_ascii_control() || matches!(b, b':' | b'\\'))
            || path.split('/').any(|part| matches!(part, "" | "." | ".."))
            || !valid_digest(&file.checksum)
            || values.insert(path, file.checksum.as_str()).is_some()
        {
            return Err(invalid());
        }
    }
    if values.get(group.entry.as_str()).copied() != Some(record.checksum()) {
        return Err(invalid());
    }
    Ok(values)
}

/// Compare the complete reviewed and independently measured inventories before loading code.
/// The caller discovers and hashes inputs, then executes only from that immutable snapshot.
pub fn verify_migration_inputs(
    records: &[MigrationRecord],
    reviewed: &[MigrationInputs],
    staged: &[MigrationInputs],
) -> Result<(), MigrationInputError> {
    verified_plan(records, reviewed, staged).map(|_| ())
}

pub(super) fn verified_plan(
    records: &[MigrationRecord],
    reviewed: &[MigrationInputs],
    staged: &[MigrationInputs],
) -> Result<Vec<MigrationRecord>, MigrationInputError> {
    let plan = ordered(records).map_err(MigrationInputError::Plan)?;
    if reviewed.len() != plan.len() || staged.len() != plan.len() {
        return Err(MigrationInputError::InvalidSet);
    }
    let approved = index(reviewed)?;
    let actual = index(staged)?;
    for record in &plan {
        let id = record.id();
        let a = approved.get(id).ok_or(MigrationInputError::InvalidSet)?;
        let b = actual.get(id).ok_or(MigrationInputError::InvalidSet)?;
        if a.entry != b.entry || files(record, a)? != files(record, b)? {
            return Err(MigrationInputError::Mismatch { id: id.into() });
        }
    }
    Ok(plan)
}
