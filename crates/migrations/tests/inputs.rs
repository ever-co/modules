// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD

use ever_module_migrations::{
    MigrationError, MigrationHost, MigrationInputError, MigrationInputFile, MigrationInputs,
    MigrationRecord, MigrationRunError, MigrationSession, run_verified_migrations,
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

#[derive(Default)]
struct Journal {
    locks: usize,
    rows: Vec<MigrationRecord>,
}

impl MigrationHost for Journal {
    type Session<'a> = &'a mut Journal;

    async fn acquire(&mut self) -> Result<Self::Session<'_>, MigrationError> {
        self.locks += 1;
        Ok(self)
    }
}

impl MigrationSession for &mut Journal {
    async fn applied(&mut self) -> Result<Vec<MigrationRecord>, MigrationError> {
        Ok(self.rows.clone())
    }

    async fn apply_and_record(&mut self, row: &MigrationRecord) -> Result<(), MigrationError> {
        self.rows.push(row.clone());
        Ok(())
    }
}

#[tokio::test]
async fn shared_input_checks() -> Result<(), Box<dyn std::error::Error>> {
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
        let reviewed = expand(&approved);
        let measured = expand(&staged);
        let verdict = verify_migration_inputs(&plan, &reviewed, &measured);
        assert_eq!(verdict.is_ok(), ok, "{name}: {verdict:?}");
        let mut host = Journal::default();
        let run = run_verified_migrations(&mut host, &plan, &reviewed, &measured).await;
        match verdict {
            Ok(()) => {
                assert_eq!(run?, plan, "{name}");
                assert_eq!(host.rows, plan, "{name}");
                assert_eq!(host.locks, 1, "{name}");
            }
            Err(error) => {
                assert_eq!(run, Err(MigrationRunError::Preflight(error)), "{name}");
                assert_eq!(host.locks, 0, "{name}");
                assert!(host.rows.is_empty(), "{name}");
            }
        }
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
    let plan = [records["next"].clone(), records["seed"].clone()];
    let inputs = [
        vectors.inputs["seed"].expand(),
        vectors.inputs["next"].expand(),
    ];
    let drift = [vectors.inputs["changed"].expand(), inputs[1].clone()];
    let mut host = Journal {
        rows: seed.to_vec(),
        ..Journal::default()
    };
    assert!(matches!(
        run_verified_migrations(&mut host, &plan, &inputs, &drift).await,
        Err(MigrationRunError::Preflight(
            MigrationInputError::Mismatch { .. }
        ))
    ));
    assert_eq!(host.locks, 0);
    assert_eq!(
        run_verified_migrations(&mut host, &plan, &inputs, &inputs).await?,
        [records["next"].clone()]
    );
    assert!(
        run_verified_migrations(&mut host, &plan, &inputs, &inputs)
            .await?
            .is_empty()
    );
    assert_eq!(host.locks, 2);
    assert_eq!(
        host.rows,
        [records["seed"].clone(), records["next"].clone()]
    );
    Ok(())
}
