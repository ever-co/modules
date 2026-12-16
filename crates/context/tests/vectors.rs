// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD

use ever_module_context::{ContextInput, ContextProvider, ExecutionContext};
use serde::Deserialize;
use serde_json::Value;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Case {
    input: Value,
    expected: Option<Value>,
    error: Option<String>,
}

fn cases() -> Result<Vec<Case>, serde_json::Error> {
    serde_json::from_str(include_str!("../../../spec/context/vectors/context.json"))
}

#[test]
fn shared_contexts() -> Result<(), Box<dyn std::error::Error>> {
    let rows = cases()?;
    assert_eq!(rows.len(), 75);
    for (index, row) in rows.into_iter().enumerate() {
        let input = match serde_json::from_value::<ContextInput>(row.input) {
            Ok(input) => input,
            Err(_) => {
                assert!(
                    row.error.is_some() && row.expected.is_none(),
                    "shape at {index}"
                );
                continue;
            }
        };
        match ExecutionContext::try_from(input) {
            Err(error) => {
                assert_eq!(
                    Some(error.field()),
                    row.error.as_deref(),
                    "field at {index}"
                );
                assert!(row.expected.is_none());
            }
            Ok(ctx) => {
                assert!(row.error.is_none(), "unexpected success at {index}");
                assert_eq!(
                    Some(serde_json::to_value(ctx)?),
                    row.expected,
                    "context at {index}"
                );
            }
        }
    }
    Ok(())
}

#[test]
fn jobs_do_not_share_authority() -> Result<(), Box<dyn std::error::Error>> {
    let sample: ContextInput = serde_json::from_value(cases()?.swap_remove(1).input)?;
    let mut other = sample.clone();
    other.tenant_id = "other".into();
    other.organization_id = None;
    other.permissions.clear();
    let left = ExecutionContext::try_from(sample)?;
    let right = ExecutionContext::try_from(other)?;
    let barrier = std::sync::Barrier::new(2);
    std::thread::scope(|scope| {
        let first = scope.spawn(|| {
            barrier.wait();
            let a = left.current();
            assert_eq!(a.tenant_id(), "tenant-a");
            assert_eq!(a.require_organization().ok(), Some("org-one"));
            assert_eq!(a.permissions(), ["stock.view", "stock.manage"]);
        });
        let second = scope.spawn(|| {
            barrier.wait();
            let b = right.current();
            assert_eq!(b.tenant_id(), "other");
            assert!(b.permissions().is_empty());
            assert!(b.require_organization().is_err());
        });
        assert!(first.join().is_ok());
        assert!(second.join().is_ok());
    });
    assert_eq!(left.actor().id(), right.actor().id());
    Ok(())
}

#[test]
fn no_implicit_context() {
    fn check<T: Send + Sync>() {}
    check::<ExecutionContext>();
    assert!(serde_json::from_str::<ContextInput>("{}").is_err());
}
