// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD

use ever_module_migrations::{
    MigrationError, MigrationHost, MigrationRecord, MigrationSession, plan_migrations,
    quote_identifier_for, run_migrations,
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
        )
    }
}

#[test]
fn shared_ledger() -> TestResult {
    let v: Vectors =
        serde_json::from_str(include_str!("../../../spec/migrations/vectors/ledger.json"))?;
    assert_eq!(
        (v.identifiers.len(), v.plans.len(), v.invalid.len()),
        (19, 15, 25)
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
    MigrationRecord::new(id, "stock", 1, &"9".repeat(64))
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
