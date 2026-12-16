// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD

#![doc = include_str!("../README.md")]

use icu_locale::{Locale, LocaleCanonicalizer};
use serde::{Deserialize, Deserializer, Serialize};
use std::collections::HashSet;
use std::fmt;

/// Unvalidated data from the authenticated host.
#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ContextInput {
    pub tenant_id: String,
    #[serde(default, deserialize_with = "present_organization")]
    pub organization_id: Option<String>,
    pub actor: ActorInput,
    pub permissions: Vec<String>,
    pub locale: String,
    pub correlation_id: String,
}

// An omitted organization is distinct from a supplied null.
fn present_organization<'de, D: Deserializer<'de>>(de: D) -> Result<Option<String>, D::Error> {
    String::deserialize(de).map(Some)
}

#[derive(Clone, Deserialize)]
pub struct ActorInput {
    pub id: String,
    pub kind: String,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum ActorKind {
    User,
    Service,
    System,
}

#[derive(Clone, Eq, PartialEq, Serialize)]
pub struct Actor {
    id: String,
    kind: ActorKind,
}

impl Actor {
    #[must_use]
    pub fn id(&self) -> &str {
        &self.id
    }

    #[must_use]
    pub fn kind(&self) -> ActorKind {
        self.kind
    }
}

/// Authority is local to one authenticated request or job. No implicit grants.
#[derive(Clone, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExecutionContext {
    tenant_id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    organization_id: Option<String>,
    actor: Actor,
    permissions: Vec<String>,
    locale: String,
    correlation_id: String,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct ContextError(&'static str);

impl ContextError {
    #[must_use]
    pub const fn field(self) -> &'static str {
        self.0
    }
}

impl fmt::Display for ContextError {
    fn fmt(&self, out: &mut fmt::Formatter<'_>) -> fmt::Result {
        out.write_str(self.field())
    }
}

impl std::error::Error for ContextError {}

fn identifier(value: &str, field: &'static str) -> Result<(), ContextError> {
    if value.is_empty()
        || value.trim_matches(|c: char| c.is_whitespace() || c == '\u{feff}') != value
        || value.chars().any(char::is_control)
    {
        return Err(ContextError(field));
    }
    Ok(())
}

fn canonical_locale(text: &str) -> Result<String, ContextError> {
    let bad = ContextError("locale");
    if text.is_empty() || !text.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-') {
        return Err(bad);
    }
    // ICU4X stores only two- and three-letter languages. ECMAScript also accepts
    // reserved five- to eight-letter language subtags. Validate the rest with ICU.
    let language = text.split_once('-').map_or(text, |(language, _)| language);
    if (5..=8).contains(&language.len()) && language.bytes().all(|b| b.is_ascii_alphabetic()) {
        let proxy = format!("und{}", &text[language.len()..]);
        let mut locale = proxy.parse::<Locale>().map_err(|_| bad)?;
        LocaleCanonicalizer::new_extended().canonicalize(&mut locale);
        let canonical = locale.to_string();
        let suffix = canonical.strip_prefix("und").ok_or(bad)?;
        return Ok(format!("{}{suffix}", language.to_ascii_lowercase()));
    }
    let mut locale = text.parse::<Locale>().map_err(|_| bad)?;
    LocaleCanonicalizer::new_extended().canonicalize(&mut locale);
    Ok(locale.to_string())
}

impl TryFrom<ContextInput> for ExecutionContext {
    type Error = ContextError;

    fn try_from(input: ContextInput) -> Result<Self, Self::Error> {
        let kind = match input.actor.kind.as_str() {
            "user" => ActorKind::User,
            "service" => ActorKind::Service,
            "system" => ActorKind::System,
            _ => return Err(ContextError("actor.kind")),
        };
        let mut keys = HashSet::new();
        let mut permissions = Vec::new();
        for key in &input.permissions {
            identifier(key, "permissions")?;
            if keys.insert(key.as_str()) {
                permissions.push(key.clone());
            }
        }
        let locale = canonical_locale(&input.locale)?;
        identifier(&input.tenant_id, "tenantId")?;
        if let Some(org) = &input.organization_id {
            identifier(org, "organizationId")?;
        }
        identifier(&input.actor.id, "actor.id")?;
        identifier(&input.correlation_id, "correlationId")?;
        Ok(Self {
            tenant_id: input.tenant_id,
            organization_id: input.organization_id,
            actor: Actor {
                id: input.actor.id,
                kind,
            },
            permissions,
            locale,
            correlation_id: input.correlation_id,
        })
    }
}

impl ExecutionContext {
    #[must_use]
    pub fn tenant_id(&self) -> &str {
        &self.tenant_id
    }

    #[must_use]
    pub fn organization_id(&self) -> Option<&str> {
        self.organization_id.as_deref()
    }

    pub fn require_organization(&self) -> Result<&str, ContextError> {
        self.organization_id().ok_or(ContextError("organizationId"))
    }

    #[must_use]
    pub fn actor(&self) -> &Actor {
        &self.actor
    }

    #[must_use]
    pub fn permissions(&self) -> &[String] {
        &self.permissions
    }

    #[must_use]
    pub fn locale(&self) -> &str {
        &self.locale
    }

    #[must_use]
    pub fn correlation_id(&self) -> &str {
        &self.correlation_id
    }
}

/// Hosts can pass a context directly or implement this trait on a request-scoped provider.
pub trait ContextProvider {
    fn current(&self) -> &ExecutionContext;
}

impl ContextProvider for ExecutionContext {
    fn current(&self) -> &ExecutionContext {
        self
    }
}
