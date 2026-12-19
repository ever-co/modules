// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD

use ever_module_access::AccessManifest;
use ever_module_migrations::{MigrationError, MigrationRecord};
use ever_module_registry::{ModuleManifest, ModuleRegistry, RegistryError, build_module_registry};
use serde::Deserialize;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Vectors {
    graphs: Vec<Option<String>>,
    invalid: Vec<Vec<Input>>,
    release: Release,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Release {
    manifests: Vec<Input>,
    order: Vec<String>,
    migrations: Vec<String>,
}

#[derive(Default, Deserialize)]
#[serde(default, deny_unknown_fields)]
struct Input {
    namespace: String,
    requires: Vec<String>,
    permissions: Vec<String>,
    features: Vec<String>,
    entities: Vec<String>,
    schema: String,
    migrations: Vec<Descriptor>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Descriptor {
    owner: String,
    id: String,
    timestamp: u64,
}
type Failure = Box<dyn std::error::Error>;
/// Rows every migration in these graphs declares it may mutate; the registration vectors carry no
/// budget column, so the test states one instead of letting the crate guess.
const MIGRATION_BUDGET: u64 = 10_000;

fn build(inputs: Vec<Input>) -> Result<ModuleRegistry, Failure> {
    let mut manifests = Vec::new();
    for x in inputs {
        let perms: Vec<_> = x.permissions.iter().map(String::as_str).collect();
        let flags: Vec<_> = x.features.iter().map(String::as_str).collect();
        let access = AccessManifest::new(&x.namespace, &perms, &flags)?;
        let mut records = Vec::new();
        for row in x.migrations {
            // A migration touches its own module's tables, which is what the module declares; a
            // module that declares no table yet still claims one, named for itself and the migration.
            let claimed: Vec<String> = if x.entities.is_empty() {
                vec![format!("{}_{}", x.namespace, row.id)]
            } else {
                x.entities.clone()
            };
            let tables: Vec<&str> = claimed.iter().map(String::as_str).collect();
            records.push(MigrationRecord::new(
                &row.id,
                &row.owner,
                row.timestamp,
                &"0".repeat(64),
                &tables,
                Some(MIGRATION_BUDGET),
            )?);
        }
        manifests.push(ModuleManifest::new(
            access, x.requires, x.entities, records, x.schema,
        )?);
    }
    Ok(build_module_registry(manifests)?)
}
fn cases() -> Result<Vectors, Failure> {
    Ok(serde_json::from_str(include_str!(
        "../../../spec/registry/vectors/registration.json"
    ))?)
}
#[test]
fn every_three_module_graph() -> Result<(), Failure> {
    let graphs = cases()?.graphs;
    let edges = [
        ("a", "b"),
        ("a", "c"),
        ("b", "a"),
        ("b", "c"),
        ("c", "a"),
        ("c", "b"),
    ];
    assert_eq!(graphs.len(), 64);
    assert_eq!(graphs.iter().flatten().count(), 25);
    for (mask, order) in graphs.into_iter().enumerate() {
        let mut inputs = Vec::new();
        for namespace in ["c", "b", "a"] {
            let mut requires = Vec::new();
            for (bit, (user, dep)) in edges.iter().enumerate() {
                if namespace == *user && mask & (1 << bit) != 0 {
                    requires.push((*dep).into());
                }
            }
            inputs.push(Input {
                namespace: namespace.into(),
                requires,
                ..Input::default()
            });
        }
        match order {
            Some(expected) => assert_eq!(
                build(inputs)?
                    .modules()
                    .iter()
                    .map(ModuleManifest::namespace)
                    .collect::<String>(),
                expected
            ),
            None => {
                let err = build(inputs).err().ok_or("accepted a cycle")?;
                assert_eq!(
                    err.downcast_ref::<RegistryError>(),
                    Some(&RegistryError::DependencyCycle)
                );
            }
        }
    }
    Ok(())
}

#[test]
fn ownership_and_declarations() -> Result<(), Failure> {
    let invalid = cases()?.invalid;
    assert_eq!(invalid.len(), 28);
    for (i, inputs) in invalid.into_iter().enumerate() {
        assert!(build(inputs).is_err(), "case {i}");
    }
    Ok(())
}

#[test]
fn startup_and_release_are_independent() -> Result<(), Failure> {
    for reverse in [false, true] {
        let mut release = cases()?.release;
        if reverse {
            release.manifests.reverse();
        }
        let host = build(release.manifests)?;
        assert_eq!(
            host.modules()
                .iter()
                .map(ModuleManifest::namespace)
                .collect::<Vec<_>>(),
            release.order
        );
        assert_eq!(
            host.migrations()
                .iter()
                .map(MigrationRecord::id)
                .collect::<Vec<_>>(),
            release.migrations
        );
        let shop = host
            .modules()
            .iter()
            .find(|item| item.namespace() == "shop")
            .ok_or("missing shop")?;
        assert_eq!(
            shop.migrations()
                .iter()
                .map(MigrationRecord::id)
                .collect::<Vec<_>>(),
            ["m2", "m9"]
        );
        assert_eq!(shop.schema(), "type Shop { name: String }");
        assert_eq!(shop.access().permissions(), ["shop.read"]);
        assert_eq!(shop.access().features(), ["shop.enabled"]);
        assert_eq!(shop.entities(), ["shop_row"]);
        let empty = build_module_registry(Vec::new())?;
        assert!(empty.modules().is_empty() && empty.migrations().is_empty());
        assert_eq!(host.modules().len(), 5);
    }
    Ok(())
}

#[test]
fn a_migration_cannot_claim_another_modules_table() -> Result<(), Failure> {
    let stock = ModuleManifest::new(
        AccessManifest::new("stock", &[], &[])?,
        vec![],
        vec!["widget".into()],
        vec![MigrationRecord::new(
            "2026_stock",
            "stock",
            1,
            &"0".repeat(64),
            &["widget"],
            Some(10),
        )?],
        String::new(),
    )?;
    let tax = ModuleManifest::new(
        AccessManifest::new("tax", &[], &[])?,
        vec![],
        vec!["tax_row".into()],
        vec![MigrationRecord::new(
            "2026_tax",
            "tax",
            2,
            &"a".repeat(64),
            &["widget"],
            Some(20),
        )?],
        String::new(),
    )?;
    assert!(
        matches!(
            build_module_registry(vec![stock, tax]),
            Err(RegistryError::Migration(
                MigrationError::TableConflict { .. }
            ))
        ),
        "the claim, not only the entity list, decides who owns a table"
    );
    Ok(())
}
