// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD

use ever_module_migrations::{
    MigrationInputError, MigrationInputFile, MigrationInputs, MigrationRecord,
    verify_migration_inputs,
};
use serde::Deserialize;
use std::collections::BTreeMap;

#[derive(Deserialize)]
struct Descriptor {
    id: String,
    owner: String,
    timestamp: u64,
    checksum: String,
    tables: Vec<String>,
    budget: u64,
}

#[derive(Deserialize)]
struct Group(String, String, Vec<(String, String)>);

impl Group {
    fn expand(&self) -> MigrationInputs {
        MigrationInputs {
            id: self.0.clone(),
            entry: self.1.clone(),
            files: self
                .2
                .iter()
                .map(|(path, digit)| MigrationInputFile {
                    path: path.clone(),
                    checksum: digit.repeat(64),
                })
                .collect(),
        }
    }
}

#[derive(Deserialize)]
struct Case(String, Vec<String>, Vec<String>, Vec<String>, bool);

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Vectors {
    records: BTreeMap<String, Descriptor>,
    inputs: BTreeMap<String, Group>,
    invalid_paths: Vec<String>,
    cases: Vec<Case>,
}

#[test]
fn shared_input_checks() -> Result<(), Box<dyn std::error::Error>> {
    let vectors: Vectors =
        serde_json::from_str(include_str!("../../../spec/migrations/vectors/inputs.json"))?;
    let mut records = BTreeMap::new();
    for (key, r) in vectors.records {
        records.insert(
            key,
            MigrationRecord::new(
                &r.id,
                &r.owner,
                r.timestamp,
                &r.checksum,
                &r.tables.iter().map(String::as_str).collect::<Vec<_>>(),
                Some(r.budget),
            )?,
        );
    }
    let expand =
        |keys: &[String]| -> Vec<_> { keys.iter().map(|k| vectors.inputs[k].expand()).collect() };
    for Case(name, release, approved, staged, ok) in vectors.cases {
        let plan: Vec<_> = release.iter().map(|k| records[k].clone()).collect();
        let verdict = verify_migration_inputs(&plan, &expand(&approved), &expand(&staged));
        assert_eq!(verdict.is_ok(), ok, "{name}: {verdict:?}");
    }
    let seed = std::slice::from_ref(&records["seed"]);
    for path in vectors.invalid_paths {
        let mut group = vectors.inputs["seed"].expand();
        group.files[1].path = path;
        let list = std::slice::from_ref(&group);
        assert!(matches!(
            verify_migration_inputs(seed, list, list),
            Err(MigrationInputError::InvalidFiles { .. })
        ));
    }
    let reviewed = [vectors.inputs["seed"].expand()];
    let staged = [vectors.inputs["changed"].expand()];
    assert_eq!(
        verify_migration_inputs(seed, &reviewed, &staged),
        Err(MigrationInputError::Mismatch { id: "Seed".into() })
    );
    Ok(())
}
