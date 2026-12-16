// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD

#![doc = include_str!("../README.md")]

use ever_module_context::ExecutionContext;
use std::collections::BTreeSet;
use std::fmt;
use std::future::Future;
use std::pin::Pin;

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum ManifestError {
    Namespace,
    Key,
    DuplicateKey,
    DuplicateNamespace,
}

impl fmt::Display for ManifestError {
    fn fmt(&self, out: &mut fmt::Formatter<'_>) -> fmt::Result {
        out.write_str(match self {
            Self::Namespace => "invalid namespace",
            Self::Key => "invalid namespaced key",
            Self::DuplicateKey => "duplicate access key",
            Self::DuplicateNamespace => "duplicate namespace owner",
        })
    }
}
impl std::error::Error for ManifestError {}

/// Declared vocabulary. Only a host policy can grant it.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct AccessManifest {
    namespace: String,
    permissions: Vec<String>,
    features: Vec<String>,
}

fn segment(text: &str) -> bool {
    text.as_bytes().first().is_some_and(u8::is_ascii_lowercase)
        && text.split('-').all(|part| {
            !part.is_empty()
                && part
                    .bytes()
                    .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit())
        })
}

impl AccessManifest {
    pub fn new(
        namespace: &str,
        permissions: &[&str],
        features: &[&str],
    ) -> Result<Self, ManifestError> {
        if !segment(namespace) {
            return Err(ManifestError::Namespace);
        }
        let mut seen = BTreeSet::new();
        for &key in permissions.iter().chain(features) {
            let Some((owner, name)) = key.split_once('.') else {
                return Err(ManifestError::Key);
            };
            if owner != namespace || !name.split('.').all(segment) {
                return Err(ManifestError::Key);
            }
            if !seen.insert(key) {
                return Err(ManifestError::DuplicateKey);
            }
        }
        Ok(Self {
            namespace: namespace.into(),
            permissions: permissions.iter().map(|k| (*k).into()).collect(),
            features: features.iter().map(|k| (*k).into()).collect(),
        })
    }

    #[must_use]
    pub fn namespace(&self) -> &str {
        &self.namespace
    }
    #[must_use]
    pub fn permissions(&self) -> &[String] {
        &self.permissions
    }
    #[must_use]
    pub fn features(&self) -> &[String] {
        &self.features
    }
}

pub fn register_access_manifests(
    input: Vec<AccessManifest>,
) -> Result<Vec<AccessManifest>, ManifestError> {
    let mut owners = BTreeSet::new();
    if input.iter().any(|entry| !owners.insert(entry.namespace())) {
        return Err(ManifestError::DuplicateNamespace);
    }
    Ok(input)
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct ProviderError;

impl fmt::Display for ProviderError {
    fn fmt(&self, out: &mut fmt::Formatter<'_>) -> fmt::Result {
        out.write_str("access provider unavailable")
    }
}
impl std::error::Error for ProviderError {}

pub type Check<'a> = Pin<Box<dyn Future<Output = Result<bool, ProviderError>> + Send + 'a>>;

pub trait PermissionChecker: Send + Sync {
    fn check_permission<'a>(&'a self, context: &'a ExecutionContext, key: &'a str) -> Check<'a>;
}

pub trait FeatureGate: Send + Sync {
    fn check_feature<'a>(&'a self, context: &'a ExecutionContext, key: &'a str) -> Check<'a>;
}

pub trait AccessPolicy: PermissionChecker + FeatureGate {}
impl<T: PermissionChecker + FeatureGate + ?Sized> AccessPolicy for T {}

#[derive(Clone, Copy)]
pub struct Requirements<'a> {
    pub all_of: &'a [&'a str],
    pub features: &'a [&'a str],
}

/// Validate the entire operation before consulting either provider.
pub async fn is_allowed(
    declaration: &AccessManifest,
    context: Option<&ExecutionContext>,
    required: Requirements<'_>,
    policy: &dyn AccessPolicy,
) -> bool {
    let Some(scope) = context else {
        return false;
    };
    let declared = |keys: &[&str], vocabulary: &[String]| {
        keys.iter()
            .all(|key| vocabulary.iter().any(|known| known == key))
    };
    if required.all_of.is_empty()
        || !declared(required.all_of, declaration.permissions())
        || !declared(required.features, declaration.features())
    {
        return false;
    }
    for key in required.all_of {
        if policy.check_permission(scope, key).await != Ok(true) {
            return false;
        }
    }
    for key in required.features {
        if policy.check_feature(scope, key).await != Ok(true) {
            return false;
        }
    }
    true
}
