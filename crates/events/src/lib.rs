// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD

#![doc = include_str!("../README.md")]

use serde::{Deserialize, Deserializer, Serialize};
use serde_json::Value;
use std::{fmt, pin::Pin};

#[derive(Debug, Clone, Copy, Eq, PartialEq)]
pub enum EventError {
    Identifier,
    EventType,
    Version,
    Timestamp,
    PayloadLimit,
}

impl fmt::Display for EventError {
    fn fmt(&self, out: &mut fmt::Formatter<'_>) -> fmt::Result {
        out.write_str(match self {
            Self::Identifier => "invalid event identifier",
            Self::EventType => "invalid event type",
            Self::Version => "invalid event version",
            Self::Timestamp => "invalid event UTC timestamp",
            Self::PayloadLimit => "event payload exceeds limits",
        })
    }
}
impl std::error::Error for EventError {}

// Missing organization is allowed. An explicit JSON null is a malformed identifier.
fn organization<'de, D: Deserializer<'de>>(de: D) -> Result<Option<String>, D::Error> {
    String::deserialize(de).map(Some)
}

#[derive(Clone, Debug, Eq, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EventScope {
    pub tenant_id: String,
    #[serde(
        default,
        deserialize_with = "organization",
        skip_serializing_if = "Option::is_none"
    )]
    pub organization_id: Option<String>,
}

fn version<'de, D: Deserializer<'de>>(de: D) -> Result<u64, D::Error> {
    let n = serde_json::Number::deserialize(de)?;
    if let Some(value) = n.as_u64() {
        return Ok(value);
    }
    // JSON clients may send 1.0 or 1e0 for the integer 1.
    match n.as_f64() {
        Some(value) if value.fract() == 0.0 && (1.0..=9_007_199_254_740_991.0).contains(&value) => {
            Ok(value as u64)
        }
        _ => Err(serde::de::Error::custom("invalid event version")),
    }
}

#[derive(Clone, Debug, Eq, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EventMetadata {
    pub scope: EventScope,
    pub event_id: String,
    pub correlation_id: String,
    #[serde(rename = "type")]
    pub event_type: String,
    #[serde(deserialize_with = "version")]
    pub version: u64,
    pub occurred_at: String,
}

fn identifier(value: &str) -> bool {
    // U+0085 is a control character. U+FEFF is trimmed by ECMAScript.
    !value.is_empty()
        && value.trim_matches(|c: char| c.is_whitespace() || c == '\u{feff}') == value
        && !value.chars().any(char::is_control)
}
fn event_type(value: &str) -> bool {
    value.contains('.')
        && value.split('.').all(|segment| {
            segment
                .as_bytes()
                .first()
                .is_some_and(u8::is_ascii_lowercase)
                && segment.split('-').all(|part| {
                    !part.is_empty()
                        && part
                            .bytes()
                            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit())
                })
        })
}
fn timestamp(text: &str) -> bool {
    const FORMAT: &[u8] = b"0000-00-00T00:00:00.000Z";
    let bytes = text.as_bytes();
    if bytes.len() != FORMAT.len()
        || !bytes.iter().zip(FORMAT).all(|(c, marker)| {
            if *marker == b'0' {
                c.is_ascii_digit()
            } else {
                c == marker
            }
        })
    {
        return false;
    }
    let pair =
        |index: usize| u32::from(bytes[index] - b'0') * 10 + u32::from(bytes[index + 1] - b'0');
    let year = pair(0) * 100 + pair(2);
    let leap = year.is_multiple_of(4) && (!year.is_multiple_of(100) || year.is_multiple_of(400));
    let days = match pair(5) {
        2 if leap => 29,
        2 => 28,
        4 | 6 | 9 | 11 => 30,
        1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
        _ => return false,
    };
    (1..=days).contains(&pair(8)) && pair(11) < 24 && pair(14) < 60 && pair(17) < 60
}

// The recursion guard runs before the next descent. Do not clone rejected inputs.
fn count_payload(value: &Value, depth: usize, remaining: &mut usize) -> Result<(), EventError> {
    if depth > 64 || *remaining == 0 {
        return Err(EventError::PayloadLimit);
    }
    *remaining -= 1;
    let mut visit = |child| count_payload(child, depth + 1, remaining);
    match value {
        Value::Array(values) => values.iter().try_for_each(&mut visit),
        Value::Object(map) => map.values().try_for_each(&mut visit),
        _ => Ok(()),
    }
}

/// Only validated snapshots can cross host ports.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct DomainEvent {
    #[serde(flatten)]
    metadata: EventMetadata,
    payload: Value,
}
impl DomainEvent {
    pub fn new(metadata: EventMetadata, payload: &Value) -> Result<Self, EventError> {
        let scope = &metadata.scope;
        if !identifier(&scope.tenant_id)
            || scope
                .organization_id
                .as_deref()
                .is_some_and(|s| !identifier(s))
            || !identifier(&metadata.event_id)
            || !identifier(&metadata.correlation_id)
        {
            return Err(EventError::Identifier);
        }
        if !event_type(&metadata.event_type) {
            return Err(EventError::EventType);
        }
        if !(1..=9_007_199_254_740_991).contains(&metadata.version) {
            return Err(EventError::Version);
        }
        if !timestamp(&metadata.occurred_at) {
            return Err(EventError::Timestamp);
        }
        let mut remaining = 100_000;
        count_payload(payload, 0, &mut remaining)?;
        Ok(Self {
            metadata,
            payload: payload.clone(),
        })
    }
    pub fn metadata(&self) -> &EventMetadata {
        &self.metadata
    }
    pub fn payload(&self) -> &Value {
        &self.payload
    }
}

pub type Delivery<'a, E> = Pin<Box<dyn Future<Output = Result<(), E>> + Send + 'a>>;

pub trait EventPublisher: Send + Sync {
    type Error;
    fn publish<'a>(&'a self, event: &'a DomainEvent) -> Delivery<'a, Self::Error>;
}

/// Enqueue on the same host transaction as the state mutation. Only the host commits.
pub trait EventOutbox<Tx>: Send + Sync {
    type Error;
    fn enqueue<'a>(
        &'a self,
        transaction: &'a mut Tx,
        event: &'a DomainEvent,
    ) -> Delivery<'a, Self::Error>;
}

/// Implementations authorize subscribers in the scope of each event.
pub trait RealtimePublisher: Send + Sync {
    type Error;
    fn notify<'a>(&'a self, event: &'a DomainEvent) -> Delivery<'a, Self::Error>;
}
