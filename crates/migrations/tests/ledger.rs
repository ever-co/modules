// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD

use ever_module_migrations::{
    MigrationError, MigrationHost, MigrationInputFile, MigrationInputs, MigrationLedger,
    MigrationRecord, MigrationRunError, MigrationSession, migration_ledger, plan_migrations,
    quote_identifier_for, run_migrations, run_verified_migrations,
};
use serde::Deserialize;
use std::collections::BTreeMap;
type TestResult = Result<(), Box<dyn std::error::Error>>;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Vectors {
    identifiers: Vec<Identifier>,
    records: BTreeMap<String, Record>,
    plans: Vec<Plan>,
    invalid: Vec<Record>,
    claims: Vec<ClaimCase>,
    #[serde(rename = "claimFailures")]
    claim_failures: Vec<ClaimFailure>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Identifier {
    driver: String,
    name: String,
    expected: Option<String>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Plan {
    release: Vec<String>,
    history: Vec<String>,
    pending: Option<Vec<String>>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Record {
    id: String,
    owner: String,
    timestamp: serde_json::Value,
    checksum: String,
    tables: Vec<String>,
    budget: serde_json::Value,
}

impl Record {
    fn parse(&self) -> Result<MigrationRecord, MigrationError> {
        MigrationRecord::new(
            &self.id,
            &self.owner,
            self.timestamp
                .as_u64()
                .ok_or(MigrationError::InvalidRecord)?,
            &self.checksum,
            &self.tables.iter().map(String::as_str).collect::<Vec<_>>(),
            self.budget.as_u64(),
        )
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ClaimCase {
    #[serde(rename = "case")]
    name: String,
    expect: String,
    records: Vec<Record>,
    #[serde(default)]
    owners: BTreeMap<String, String>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ClaimFailure {
    record: Record,
    expect: String,
}

fn claim_records(case: &ClaimCase) -> Result<Vec<MigrationRecord>, MigrationError> {
    case.records
        .iter()
        .map(Record::parse)
        .collect::<Result<Vec<_>, _>>()
}

#[test]
fn shared_claims() -> TestResult {
    let v: Vectors =
        serde_json::from_str(include_str!("../../../spec/migrations/vectors/ledger.json"))?;
    for case in &v.claims {
        let records = claim_records(case)?;
        let derived = migration_ledger(&records);
        match case.expect.as_str() {
            "ok" => {
                let ledger: MigrationLedger = derived?;
                if case.name == "UTF-8 byte limit and order" {
                    assert_eq!(
                        records[0].tables(),
                        case.owners.keys().cloned().collect::<Vec<_>>()
                    );
                }
                for (table, owner) in &case.owners {
                    assert_eq!(
                        ledger.owner_of_table(table),
                        Some(owner.as_str()),
                        "{}/{}",
                        case.name,
                        table
                    );
                }
                assert_eq!(
                    ledger.report(),
                    case.owners
                        .iter()
                        .map(|(table, owner)| format!("{table} {owner}\n"))
                        .collect::<String>()
                );
            }
            expect => match (expect, derived) {
                ("TableConflict", Err(MigrationError::TableConflict { .. })) => {}
                (_, Err(error)) => panic!("{}: expected {expect}, got {error}", case.name),
                (_, Ok(ledger)) => panic!("{} must refuse, got {}", case.name, ledger.report()),
            },
        }
    }
    for case in &v.claim_failures {
        let text = match case.record.parse() {
            Ok(_) => panic!("{} must be refused", case.record.id),
            Err(error) => error.to_string(),
        };
        assert!(text.contains(&case.expect), "{}: {text}", case.record.id);
    }
    Ok(())
}

#[test]
fn a_release_is_refused_before_it_runs_when_one_table_has_two_owners() -> TestResult {
    let stock = MigrationRecord::new(
        "2026_stock",
        "stock",
        1,
        &"a".repeat(64),
        &["widget"],
        Some(10),
    )?;
    let tax = MigrationRecord::new(
        "2026_tax",
        "tax-v2",
        2,
        &"b".repeat(64),
        &["widget"],
        Some(20),
    )?;
    assert_eq!(
        plan_migrations(&[stock.clone(), tax.clone()], &[]),
        Err(MigrationError::TableConflict {
            id: "2026_tax".to_owned(),
            table: "widget".to_owned(),
            owner: "stock".to_owned(),
        })
    );
    assert!(
        matches!(
            plan_migrations(&[tax.clone(), stock.clone()], &[]),
            Err(MigrationError::TableConflict { .. })
        ),
        "the owner is whoever was declared first, either order refuses"
    );
    Ok(())
}

#[test]
fn a_record_without_a_claim_or_a_budget_is_refused() -> TestResult {
    assert_eq!(
        MigrationRecord::new("2026_stock", "stock", 1, &"a".repeat(64), &[], Some(10)),
        Err(MigrationError::MissingTableClaim {
            id: "2026_stock".to_owned()
        })
    );
    assert_eq!(
        MigrationRecord::new("2026_stock", "stock", 1, &"a".repeat(64), &["widget"], None),
        Err(MigrationError::MissingBudget {
            id: "2026_stock".to_owned()
        })
    );
    assert_eq!(
        MigrationRecord::new(
            "2026_stock",
            "stock",
            1,
            &"a".repeat(64),
            &["widget"],
            Some(0)
        ),
        Err(MigrationError::InvalidBudget {
            id: "2026_stock".to_owned()
        })
    );
    assert!(matches!(
        MigrationRecord::new(
            "2026_stock",
            "stock",
            1,
            &"a".repeat(64),
            &["public.widget"],
            Some(10)
        ),
        Err(MigrationError::InvalidIdentifier)
    ));
    let record = MigrationRecord::new(
        "2026_stock",
        "stock",
        1,
        &"a".repeat(64),
        &["widget", "widget", "sprocket"],
        Some(10),
    )?;
    assert_eq!(
        record.tables(),
        ["sprocket".to_owned(), "widget".to_owned()],
        "claims are sorted and de-duplicated"
    );
    assert_eq!(record.budget(), 10);
    Ok(())
}

// The claim and the budget are part of the descriptor, so a ledger row that renamed, dropped or
// resized what a migration declares is a different migration: the release stops before writing.
#[test]
fn a_ledger_row_that_changed_the_claim_or_the_budget_is_refused() -> TestResult {
    let v: Vectors =
        serde_json::from_str(include_str!("../../../spec/migrations/vectors/ledger.json"))?;
    let base = v.records["base"].parse()?;
    let claim_drift = v.records["claimDrift"].parse()?;
    let budget_drift = v.records["budgetDrift"].parse()?;
    assert_eq!(base.id(), claim_drift.id());
    assert_ne!(
        base.tables(),
        claim_drift.tables(),
        "the same ID, another table"
    );
    assert_eq!(base.checksum(), budget_drift.checksum());
    assert_ne!(base.budget(), budget_drift.budget());
    assert_eq!(
        plan_migrations(std::slice::from_ref(&base), &[claim_drift]),
        Err(MigrationError::HistoryMismatch { position: 1 })
    );
    assert_eq!(
        plan_migrations(std::slice::from_ref(&base), &[budget_drift]),
        Err(MigrationError::HistoryMismatch { position: 1 })
    );
    Ok(())
}

#[test]
fn shared_ledger() -> TestResult {
    let v: Vectors =
        serde_json::from_str(include_str!("../../../spec/migrations/vectors/ledger.json"))?;
    assert_eq!(
        (v.identifiers.len(), v.plans.len(), v.invalid.len()),
        (19, 17, 25)
    );
    for case in v.identifiers {
        assert_eq!(
            quote_identifier_for(&case.driver, &case.name).ok(),
            case.expected
        );
    }
    for bad in v.invalid {
        assert_eq!(bad.parse(), Err(MigrationError::InvalidRecord));
    }
    let expand = |names: &[String]| {
        names
            .iter()
            .map(|name| v.records[name].parse())
            .collect::<Result<Vec<_>, _>>()
    };
    for case in v.plans {
        let got = plan_migrations(&expand(&case.release)?, &expand(&case.history)?);
        if let Some(keys) = case.pending {
            assert_eq!(got?, expand(&keys)?);
        } else {
            assert!(got.is_err());
        }
    }
    Ok(())
}

#[derive(Default)]
struct Host {
    history: Vec<MigrationRecord>,
    locked: bool,
    reads: usize,
    locks: usize,
    writes: usize,
    fault: Option<Fault>,
}
#[derive(Clone, Copy)]
enum Fault {
    NoCommit,
    ExtraCommit,
    Rewrite,
    Fail,
    Hang,
}

struct Lease<'a>(&'a mut Host);
impl Drop for Lease<'_> {
    fn drop(&mut self) {
        assert!(self.0.locked);
        self.0.locked = false;
    }
}
impl MigrationHost for Host {
    type Session<'a> = Lease<'a>;
    async fn acquire(&mut self) -> Result<Lease<'_>, MigrationError> {
        assert!(!self.locked);
        self.locked = true;
        self.locks += 1;
        Ok(Lease(self))
    }
}
impl MigrationSession for Lease<'_> {
    async fn applied(&mut self) -> Result<Vec<MigrationRecord>, MigrationError> {
        assert!(self.0.locked);
        self.0.reads += 1;
        Ok(self.0.history.clone())
    }
    async fn apply_and_record(&mut self, entry: &MigrationRecord) -> Result<(), MigrationError> {
        assert!(self.0.locked);
        self.0.writes += 1;
        match self.0.fault {
            Some(Fault::NoCommit) => return Ok(()),
            Some(Fault::Fail) => return Err(MigrationError::Host),
            Some(Fault::Rewrite) => self.0.history.clear(),
            Some(Fault::Hang) => std::future::pending::<()>().await,
            _ => {}
        }
        self.0.history.push(entry.clone());
        if let Some(Fault::ExtraCommit) = self.0.fault {
            self.0.history.push(record("c")?);
        }
        Ok(())
    }
}

fn record(id: &str) -> Result<MigrationRecord, MigrationError> {
    let table = format!("t_{id}");
    MigrationRecord::new(id, "stock", 1, &"9".repeat(64), &[table.as_str()], Some(10))
}

#[tokio::test]
async fn one_lease_through_final_read_and_restart() -> TestResult {
    let release = [record("b")?, record("a")?, record("c")?];
    let mut host = Host {
        history: vec![record("a")?],
        ..Host::default()
    };
    assert_eq!(
        run_migrations(&mut host, &release).await?,
        [record("b")?, record("c")?]
    );
    assert_eq!(
        (host.reads, host.writes, host.locks, host.locked),
        (3, 2, 1, false)
    );
    assert!(run_migrations(&mut host, &release).await?.is_empty());
    assert_eq!(
        (host.reads, host.writes, host.locks, host.locked),
        (4, 2, 2, false)
    );
    Ok(())
}

#[tokio::test]
async fn rejects_invalid_release_before_lock_and_history_before_write() -> TestResult {
    let mut host = Host::default();
    assert_eq!(
        run_migrations(&mut host, &[record("a")?, record("a")?]).await,
        Err(MigrationError::DuplicateId)
    );
    assert_eq!(host.locks, 0);
    host.history.push(record("b")?);
    assert_eq!(
        run_migrations(&mut host, &[record("a")?, record("b")?]).await,
        Err(MigrationError::HistoryMismatch { position: 1 })
    );
    assert_eq!((host.writes, host.locked), (0, false));
    Ok(())
}

#[tokio::test]
async fn failed_verification_stops_without_retry() -> TestResult {
    let release = [record("a")?, record("b")?, record("c")?];
    for (fault, expected) in [
        (Fault::NoCommit, MigrationError::UnexpectedCommit),
        (Fault::ExtraCommit, MigrationError::UnexpectedCommit),
        (
            Fault::Rewrite,
            MigrationError::HistoryMismatch { position: 1 },
        ),
        (Fault::Fail, MigrationError::Host),
    ] {
        let mut host = Host {
            history: vec![record("a")?],
            fault: Some(fault),
            ..Host::default()
        };
        assert_eq!(run_migrations(&mut host, &release).await, Err(expected));
        assert_eq!((host.locks, host.writes, host.locked), (1, 1, false));
    }
    Ok(())
}

#[tokio::test]
async fn verified_run_checks_every_commit_and_releases_the_lease_on_failure() -> TestResult {
    let release = [record("b")?, record("a")?];
    let inputs = release.each_ref().map(|row| MigrationInputs {
        id: row.id().to_owned(),
        entry: "schema.sql".into(),
        files: vec![MigrationInputFile {
            path: "schema.sql".into(),
            checksum: row.checksum().to_owned(),
        }],
    });
    let mut host = Host {
        history: vec![record("a")?],
        fault: Some(Fault::NoCommit),
        ..Host::default()
    };
    assert_eq!(
        run_verified_migrations(&mut host, &release, &inputs, &inputs).await,
        Err(MigrationRunError::Execution(
            MigrationError::UnexpectedCommit
        ))
    );
    assert_eq!(
        (host.reads, host.writes, host.locks, host.locked),
        (2, 1, 1, false)
    );
    assert_eq!(host.history, [record("a")?]);
    Ok(())
}

#[test]
fn cancel_during_write_releases_lease() -> TestResult {
    let mut host = Host {
        fault: Some(Fault::Hang),
        ..Host::default()
    };
    let release = [record("a")?];
    {
        let mut future = std::pin::pin!(run_migrations(&mut host, &release));
        let mut cx = std::task::Context::from_waker(std::task::Waker::noop());
        assert!(future.as_mut().poll(&mut cx).is_pending());
    }
    assert_eq!((host.locked, host.writes), (false, 1));
    Ok(())
}
