use alloc::format;
use alloc::string::{String, ToString};
use alloc::vec::Vec;
use core::fmt;

use serde::{Deserialize, Serialize};

pub const RECORDS_MAP_TAIL: &str = "records";
pub const SECRETS_MAP_TAIL: &str = "secrets";
pub const SECRETS_KEY: &str = "africastalking";
pub const MAX_CONTACTS: usize = 3;
const MAX_NOTE_CHARS: usize = 300;
const MAX_NAME_CHARS: usize = 40;
const MAX_SMS_CHARS: usize = 400;
#[cfg(feature = "fast")]
const MIN_INTERVAL: u32 = 0;
#[cfg(not(feature = "fast"))]
const MIN_INTERVAL: u32 = 6;
#[cfg(feature = "fast")]
const MIN_GRACE: u32 = 0;
#[cfg(not(feature = "fast"))]
const MIN_GRACE: u32 = 1;

#[derive(Debug)]
pub enum SalamaError {
    InvalidInput(String),
    NoRecord,
    CorruptRecord,
    SelfOnly,
    NoCaller,
    NotConfigured,
    Delivery,
}

impl fmt::Display for SalamaError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            SalamaError::InvalidInput(field) => write!(f, "invalid input: {}", field),
            SalamaError::NoRecord => write!(f, "no record for this user"),
            SalamaError::CorruptRecord => write!(f, "stored record could not be read"),
            SalamaError::SelfOnly => write!(f, "only the account holder may call this"),
            SalamaError::NoCaller => write!(f, "no calling user"),
            SalamaError::NotConfigured => write!(f, "sms provider is not configured"),
            SalamaError::Delivery => write!(f, "sms provider rejected the request"),
        }
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct Contact {
    pub name: String,
    pub phone: String,
}

#[derive(Deserialize, Debug)]
#[serde(deny_unknown_fields)]
pub struct Registration {
    pub display_name: String,
    pub contacts: Vec<Contact>,
    #[serde(default)]
    pub note: String,
    pub interval_hours: u32,
    pub grace_hours: u32,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Record {
    pub display_name: String,
    pub contacts: Vec<Contact>,
    pub note: String,
    pub interval_hours: u32,
    pub grace_hours: u32,
    pub last_checkin: u64,
    pub alerted_at: u64,
    #[serde(default)]
    pub link_code: String,
}

fn default_path() -> String {
    "/version1/messaging".to_string()
}

#[derive(Deserialize, Debug)]
pub struct SmsConfig {
    pub host: String,
    pub username: String,
    pub api_key: String,
    #[serde(default)]
    pub sender: Option<String>,
    #[serde(default = "default_path")]
    pub path: String,
}

#[derive(Debug, PartialEq, Clone, Copy)]
pub enum State {
    Ok,
    Due,
    Alerted,
}

impl State {
    pub fn as_str(&self) -> &'static str {
        match self {
            State::Ok => "ok",
            State::Due => "due",
            State::Alerted => "alerted",
        }
    }
}

pub fn caller_key(did: Option<&[u8]>) -> Result<String, SalamaError> {
    match did {
        Some(value) if !value.is_empty() => Ok(hex::encode(value)),
        _ => Err(SalamaError::NoCaller),
    }
}

pub fn self_only_key(did: Option<&[u8]>, delegated: bool) -> Result<String, SalamaError> {
    if delegated {
        return Err(SalamaError::SelfOnly);
    }
    caller_key(did)
}

fn valid_phone(phone: &str) -> bool {
    let digits = match phone.strip_prefix('+') {
        Some(rest) => rest,
        None => return false,
    };
    (7..=14).contains(&digits.len()) && digits.chars().all(|c| c.is_ascii_digit())
}

pub fn parse_registration(bytes: &[u8]) -> Result<Registration, SalamaError> {
    let reg: Registration = serde_json::from_slice(bytes)
        .map_err(|_| SalamaError::InvalidInput("registration".to_string()))?;
    let name_len = reg.display_name.trim().chars().count();
    if name_len == 0 || name_len > MAX_NAME_CHARS {
        return Err(SalamaError::InvalidInput("display_name".to_string()));
    }
    if reg.contacts.is_empty() || reg.contacts.len() > MAX_CONTACTS {
        return Err(SalamaError::InvalidInput("contacts".to_string()));
    }
    for contact in &reg.contacts {
        let len = contact.name.trim().chars().count();
        if len == 0 || len > MAX_NAME_CHARS {
            return Err(SalamaError::InvalidInput("contact name".to_string()));
        }
        if !valid_phone(&contact.phone) {
            return Err(SalamaError::InvalidInput("contact phone".to_string()));
        }
    }
    if reg.note.chars().count() > MAX_NOTE_CHARS {
        return Err(SalamaError::InvalidInput("note".to_string()));
    }
    if !(MIN_INTERVAL..=72).contains(&reg.interval_hours) {
        return Err(SalamaError::InvalidInput("interval_hours".to_string()));
    }
    if !(MIN_GRACE..=24).contains(&reg.grace_hours) {
        return Err(SalamaError::InvalidInput("grace_hours".to_string()));
    }
    Ok(reg)
}

pub fn new_record(reg: Registration, now: u64) -> Record {
    Record {
        display_name: reg.display_name.trim().to_string(),
        contacts: reg.contacts,
        note: reg.note.trim().to_string(),
        interval_hours: reg.interval_hours,
        grace_hours: reg.grace_hours,
        last_checkin: now,
        alerted_at: 0,
        link_code: String::new(),
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct LinkInput {
    code: String,
}

pub fn parse_link(bytes: &[u8]) -> Result<String, SalamaError> {
    let input: LinkInput =
        serde_json::from_slice(bytes).map_err(|_| SalamaError::InvalidInput("link".to_string()))?;
    let ok = (6..=16).contains(&input.code.len())
        && input.code.chars().all(|c| c.is_ascii_alphanumeric());
    if ok {
        Ok(input.code)
    } else {
        Err(SalamaError::InvalidInput("code".to_string()))
    }
}

pub fn apply_checkin(record: &mut Record, now: u64) {
    record.last_checkin = now;
    record.alerted_at = 0;
}

pub fn deadline(record: &Record) -> u64 {
    record.last_checkin + (record.interval_hours as u64 + record.grace_hours as u64) * 3600
}

pub fn state(record: &Record, now: u64) -> State {
    if now <= deadline(record) {
        State::Ok
    } else if record.alerted_at > record.last_checkin {
        State::Alerted
    } else {
        State::Due
    }
}

pub fn seconds_until_due(record: &Record, now: u64) -> u64 {
    deadline(record).saturating_sub(now)
}

pub fn recipients(record: &Record) -> String {
    let phones: Vec<&str> = record.contacts.iter().map(|c| c.phone.as_str()).collect();
    phones.join(",")
}

pub fn sms_body(record: &Record, now: u64) -> String {
    let hours = now.saturating_sub(record.last_checkin) / 3600;
    let mut text = format!(
        "Salama Check: {} has not checked in for about {} hours. Please try to reach them.",
        record.display_name, hours
    );
    if !record.note.is_empty() {
        text.push_str(" Their note: ");
        text.push_str(&record.note);
    }
    text.chars().take(MAX_SMS_CHARS).collect()
}

fn percent_encode(input: &str) -> String {
    let mut out = String::new();
    for byte in input.bytes() {
        match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(byte as char)
            }
            _ => out.push_str(&format!("%{:02X}", byte)),
        }
    }
    out
}

pub fn form_body(pairs: &[(&str, &str)]) -> String {
    let parts: Vec<String> = pairs
        .iter()
        .map(|(k, v)| format!("{}={}", percent_encode(k), percent_encode(v)))
        .collect();
    parts.join("&")
}

pub fn parse_sms_config(bytes: &[u8]) -> Result<SmsConfig, SalamaError> {
    serde_json::from_slice(bytes).map_err(|_| SalamaError::NotConfigured)
}
