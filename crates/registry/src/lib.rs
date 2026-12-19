// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD

#![doc = include_str!("../README.md")]

use ever_module_access::AccessManifest;
use ever_module_migrations::{MigrationError, MigrationRecord, plan_migrations};
use std::collections::{BTreeMap, BTreeSet};
use std::fmt;

// Not `Copy`: `MigrationError` now carries the offending id, table and owner, so a registry error
// that wraps one carries them too. A host that needs the error twice clones it.
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum RegistryError {
    InvalidDependency,
    DuplicateDependency,
    SelfDependency,
    DuplicateModule,
    MissingModule,
    DependencyCycle,
    InvalidTable,
    DuplicateTable,
    MigrationOwner,
    Migration(MigrationError),
}
impl fmt::Display for RegistryError {
    fn fmt(&self, out: &mut fmt::Formatter<'_>) -> fmt::Result {
        out.write_str(match self {
            Self::InvalidDependency => "invalid dependency namespace",
            Self::DuplicateDependency => "duplicate dependency",
            Self::SelfDependency => "module requires itself",
            Self::DuplicateModule => "duplicate module namespace",
            Self::MissingModule => "missing required module",
            Self::DependencyCycle => "module dependency cycle",
            Self::InvalidTable => "invalid physical table name",
            Self::DuplicateTable => "duplicate physical table",
            Self::MigrationOwner => "migration owner mismatch",
            Self::Migration(error) => return fmt::Display::fmt(error, out),
        })
    }
}
impl std::error::Error for RegistryError {}
impl From<MigrationError> for RegistryError {
    fn from(error: MigrationError) -> Self {
        Self::Migration(error)
    }
}

/// Immutable metadata only. The host chooses each implementation separately.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ModuleManifest {
    access: AccessManifest,
    requires: Vec<String>,
    entities: Vec<String>,
    migrations: Vec<MigrationRecord>,
    schema: String,
}

impl ModuleManifest {
    pub fn new(
        access: AccessManifest,
        requires: Vec<String>,
        entities: Vec<String>,
        migrations: Vec<MigrationRecord>,
        schema: String,
    ) -> Result<Self, RegistryError> {
        let mut deps = BTreeSet::new();
        for dependency in &requires {
            if dependency == access.namespace() {
                return Err(RegistryError::SelfDependency);
            }
            AccessManifest::new(dependency, &[], &[])
                .map_err(|_| RegistryError::InvalidDependency)?;
            if !deps.insert(dependency) {
                return Err(RegistryError::DuplicateDependency);
            }
        }
        let mut declared = BTreeSet::new();
        for table in &entities {
            if !table
                .as_bytes()
                .first()
                .is_some_and(|b| b.is_ascii_alphabetic() || *b == b'_')
                || !table
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b == b'_')
            {
                return Err(RegistryError::InvalidTable);
            }
            if !declared.insert(table.to_ascii_lowercase()) {
                return Err(RegistryError::DuplicateTable);
            }
        }
        if migrations
            .iter()
            .any(|row| row.owner() != access.namespace())
        {
            return Err(RegistryError::MigrationOwner);
        }
        Ok(Self {
            access,
            requires,
            entities,
            migrations: plan_migrations(&migrations, &[])?,
            schema,
        })
    }
    #[must_use]
    pub fn namespace(&self) -> &str {
        self.access.namespace()
    }
    #[must_use]
    pub fn access(&self) -> &AccessManifest {
        &self.access
    }
    #[must_use]
    pub fn requires(&self) -> &[String] {
        &self.requires
    }
    #[must_use]
    pub fn entities(&self) -> &[String] {
        &self.entities
    }
    #[must_use]
    pub fn migrations(&self) -> &[MigrationRecord] {
        &self.migrations
    }
    #[must_use]
    pub fn schema(&self) -> &str {
        &self.schema
    }
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ModuleRegistry {
    modules: Vec<ModuleManifest>,
    migrations: Vec<MigrationRecord>,
}

impl ModuleRegistry {
    /// Startup order, with lexicographic ties resolved after every newly ready module.
    #[must_use]
    pub fn modules(&self) -> &[ModuleManifest] {
        &self.modules
    }
    /// Database release order, independent of startup dependencies.
    #[must_use]
    pub fn migrations(&self) -> &[MigrationRecord] {
        &self.migrations
    }
}

pub fn build_module_registry(input: Vec<ModuleManifest>) -> Result<ModuleRegistry, RegistryError> {
    let mut pending = BTreeMap::new();
    let mut tables = BTreeSet::new();
    let mut dependants = BTreeMap::<String, Vec<String>>::new();
    let mut ready = BTreeSet::new();
    for manifest in input {
        let name = manifest.namespace().to_owned();
        if pending.contains_key(&name) {
            return Err(RegistryError::DuplicateModule);
        }
        for table in manifest.entities() {
            if !tables.insert(table.to_ascii_lowercase()) {
                return Err(RegistryError::DuplicateTable);
            }
        }
        for dependency in manifest.requires() {
            dependants
                .entry(dependency.clone())
                .or_default()
                .push(name.clone());
        }
        let count = manifest.requires().len();
        if count == 0 {
            ready.insert(name.clone());
        }
        pending.insert(name, (count, manifest));
    }
    if dependants.keys().any(|name| !pending.contains_key(name)) {
        return Err(RegistryError::MissingModule);
    }
    let mut modules = Vec::with_capacity(pending.len());
    let mut records = Vec::new();
    while let Some(name) = ready.pop_first() {
        let (_, manifest) = pending.remove(&name).ok_or(RegistryError::MissingModule)?;
        records.extend_from_slice(manifest.migrations());
        modules.push(manifest);
        for next in dependants.remove(&name).unwrap_or_default() {
            let (remaining, _) = pending.get_mut(&next).ok_or(RegistryError::MissingModule)?;
            *remaining = remaining
                .checked_sub(1)
                .ok_or(RegistryError::DuplicateDependency)?;
            if *remaining == 0 {
                ready.insert(next);
            }
        }
    }
    if !pending.is_empty() {
        return Err(RegistryError::DependencyCycle);
    }
    Ok(ModuleRegistry {
        modules,
        migrations: plan_migrations(&records, &[])?,
    })
}
