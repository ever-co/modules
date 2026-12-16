// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD

use ever_module_access::{
    AccessManifest, Check, FeatureGate, ManifestError, PermissionChecker, ProviderError,
    Requirements, is_allowed, register_access_manifests,
};
use ever_module_context::{ActorInput, ContextInput, ExecutionContext};
use serde::Deserialize;
use std::sync::Mutex;

#[derive(Deserialize)]
struct Vectors {
    registration: Vec<Registration>,
    checks: Vec<Decision>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Registration {
    namespace: String,
    permissions: Vec<String>,
    features: Vec<String>,
    valid: bool,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Decision {
    all_of: Vec<String>,
    features: Vec<String>,
    fail_at: String,
    failure: String,
    missing: bool,
    visited: Vec<String>,
    allowed: bool,
}
fn rows() -> Result<Vectors, serde_json::Error> {
    serde_json::from_str(include_str!("../../../spec/access/vectors/access.json"))
}
fn refs(keys: &[String]) -> Vec<&str> {
    keys.iter().map(String::as_str).collect()
}

#[test]
fn shared_registration() -> Result<(), Box<dyn std::error::Error>> {
    let entries = rows()?.registration;
    assert_eq!(entries.len(), 46);
    for case in entries {
        let registration = AccessManifest::new(
            &case.namespace,
            &refs(&case.permissions),
            &refs(&case.features),
        );
        assert_eq!(registration.is_ok(), case.valid, "{:?}", case.permissions);
        if let Ok(snapshot) = registration {
            assert_eq!(snapshot.namespace(), case.namespace);
            assert_eq!(snapshot.permissions(), case.permissions);
            assert_eq!(snapshot.features(), case.features);
        }
    }
    let one = AccessManifest::new("one", &["one.read"], &[])?;
    let two = AccessManifest::new("two", &["two.read"], &[])?;
    let entries = register_access_manifests(vec![one.clone(), two])?;
    assert_eq!(entries[0], one);
    let same = AccessManifest::new("one", &["one.write"], &[])?;
    assert_eq!(
        register_access_manifests(vec![one, same]),
        Err(ManifestError::DuplicateNamespace)
    );
    Ok(())
}

struct Policy<'a> {
    calls: Mutex<Vec<String>>,
    scenario: &'a Decision,
    context: &'a ExecutionContext,
}
impl Policy<'_> {
    fn check<'a>(&'a self, context: &'a ExecutionContext, key: &'a str) -> Check<'a> {
        Box::pin(async move {
            assert!(std::ptr::eq(context, self.context));
            self.calls
                .lock()
                .map_err(|_| ProviderError)?
                .push(key.into());
            if key != self.scenario.fail_at {
                return Ok(true);
            }
            match self.scenario.failure.as_str() {
                "deny" => Ok(false),
                "error" => Err(ProviderError),
                _ => unreachable!(),
            }
        })
    }
}
impl PermissionChecker for Policy<'_> {
    fn check_permission<'a>(&'a self, context: &'a ExecutionContext, key: &'a str) -> Check<'a> {
        assert!(matches!(key, "cart.read" | "cart.write"));
        self.check(context, key)
    }
}
impl FeatureGate for Policy<'_> {
    fn check_feature<'a>(&'a self, context: &'a ExecutionContext, key: &'a str) -> Check<'a> {
        assert!(matches!(key, "cart.enabled" | "cart.beta"));
        self.check(context, key)
    }
}

#[tokio::test]
async fn shared_decisions() -> Result<(), Box<dyn std::error::Error>> {
    let declaration = AccessManifest::new(
        "cart",
        &["cart.read", "cart.write"],
        &["cart.enabled", "cart.beta"],
    )?;
    let context = ExecutionContext::try_from(ContextInput {
        actor: ActorInput {
            id: "worker".into(),
            kind: "system".into(),
        },
        tenant_id: "north".into(),
        organization_id: Some("west".into()),
        permissions: vec![],
        locale: "en".into(),
        correlation_id: "probe".into(),
    })?;
    let cases = rows()?.checks;
    assert_eq!(cases.len(), 20);
    for scenario in &cases {
        let policy = Policy {
            calls: Mutex::new(Vec::new()),
            scenario,
            context: &context,
        };
        let scope = (!scenario.missing).then_some(&context);
        let operation = Requirements {
            all_of: &refs(&scenario.all_of),
            features: &refs(&scenario.features),
        };
        assert_eq!(
            is_allowed(&declaration, scope, operation, &policy).await,
            scenario.allowed
        );
        assert_eq!(
            policy.calls.into_inner().map_err(|_| ProviderError)?,
            scenario.visited
        );
    }
    Ok(())
}
