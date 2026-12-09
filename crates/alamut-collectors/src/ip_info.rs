//! IP geo / ASN lookup via several free providers, with fallback.
//!
//! Requests are made server-side (the browser's `Origin` header trips CORS on
//! some public endpoints). Providers are tried in order until one returns
//! useful data. `ALAMUT_IPINFO_BASE` still overrides the chain with a custom
//! asip-style endpoint.

use anyhow::{bail, Context, Result};
use once_cell::sync::Lazy;
use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashMap;
use std::time::{Duration, Instant};

const ENV_IPINFO_KEY: &str = "ALAMUT_IPINFO_KEY";
const ENV_IPINFO_BASE: &str = "ALAMUT_IPINFO_BASE";
const CACHE_TTL: Duration = Duration::from_secs(3600);
const PROVIDER_TIMEOUT: Duration = Duration::from_secs(8);

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct IpInfo {
    pub ip: String,
    pub asn: Option<i64>,
    #[serde(rename = "as")]
    pub as_name: Option<String>,
    pub country: Option<String>,
}

impl IpInfo {
    fn is_useful(&self) -> bool {
        self.asn.is_some() || self.as_name.is_some() || self.country.is_some()
    }
}

struct CacheEntry {
    info: Option<IpInfo>,
    at: Instant,
}

static CACHE: Lazy<Mutex<HashMap<String, CacheEntry>>> =
    Lazy::new(|| Mutex::new(HashMap::new()));

/// Free, keyless IP lookup providers, tried in order.
#[derive(Clone, Copy)]
enum Provider {
    IpWhoIs,
    IpApiCo,
    IpApiCom,
}

impl Provider {
    const ALL: [Provider; 3] = [Provider::IpWhoIs, Provider::IpApiCo, Provider::IpApiCom];

    fn name(self) -> &'static str {
        match self {
            Provider::IpWhoIs => "ipwho.is",
            Provider::IpApiCo => "ipapi.co",
            Provider::IpApiCom => "ip-api.com",
        }
    }

    fn url(self, ip: &str) -> String {
        match self {
            Provider::IpWhoIs => format!("https://ipwho.is/{ip}"),
            Provider::IpApiCo => format!("https://ipapi.co/{ip}/json/"),
            Provider::IpApiCom => format!(
                "http://ip-api.com/json/{ip}?fields=status,message,query,country,as,asname"
            ),
        }
    }

    async fn fetch(self, client: &reqwest::Client, ip: &str) -> Result<IpInfo> {
        let res = client
            .get(self.url(ip))
            .send()
            .await
            .with_context(|| format!("{} request", self.name()))?;
        if !res.status().is_success() {
            bail!("{} HTTP {}", self.name(), res.status());
        }
        let raw: Value = res
            .json()
            .await
            .with_context(|| format!("{} json", self.name()))?;
        self.parse(ip, &raw)
    }

    fn parse(self, ip: &str, raw: &Value) -> Result<IpInfo> {
        match self {
            // {"success":true,"ip":"..","country":"..","connection":{"asn":15169,"org":".."}}
            Provider::IpWhoIs => {
                if raw.get("success").and_then(Value::as_bool) == Some(false) {
                    bail!(
                        "ipwho.is: {}",
                        value_str(raw, "message").unwrap_or_else(|| "lookup failed".into())
                    );
                }
                let connection = raw.get("connection");
                Ok(IpInfo {
                    ip: value_str(raw, "ip").unwrap_or_else(|| ip.to_string()),
                    asn: connection.and_then(|c| value_i64(c, "asn")),
                    as_name: connection
                        .and_then(|c| value_str(c, "org").or_else(|| value_str(c, "isp"))),
                    country: value_str(raw, "country"),
                })
            }
            // {"ip":"..","country_name":"..","asn":"AS15169","org":".."}
            Provider::IpApiCo => {
                if raw.get("error").and_then(Value::as_bool) == Some(true) {
                    bail!(
                        "ipapi.co: {}",
                        value_str(raw, "reason").unwrap_or_else(|| "lookup failed".into())
                    );
                }
                Ok(IpInfo {
                    ip: value_str(raw, "ip").unwrap_or_else(|| ip.to_string()),
                    asn: value_str(raw, "asn").and_then(|s| parse_asn(&s)),
                    as_name: value_str(raw, "org"),
                    country: value_str(raw, "country_name"),
                })
            }
            // {"status":"success","country":"..","as":"AS15169 Google LLC","asname":"GOOGLE"}
            Provider::IpApiCom => {
                if value_str(raw, "status").as_deref() != Some("success") {
                    bail!(
                        "ip-api.com: {}",
                        value_str(raw, "message").unwrap_or_else(|| "lookup failed".into())
                    );
                }
                let as_field = value_str(raw, "as");
                Ok(IpInfo {
                    ip: value_str(raw, "query").unwrap_or_else(|| ip.to_string()),
                    asn: as_field.as_deref().and_then(parse_asn),
                    as_name: value_str(raw, "asname"),
                    country: value_str(raw, "country"),
                })
            }
        }
    }
}

fn value_str(value: &Value, key: &str) -> Option<String> {
    value
        .get(key)
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
}

fn value_i64(value: &Value, key: &str) -> Option<i64> {
    match value.get(key) {
        Some(Value::Number(n)) => n.as_i64(),
        Some(Value::String(s)) => s.trim().parse().ok(),
        _ => None,
    }
}

/// Parse an AS number from strings like `"AS15169"` or `"AS15169 Google LLC"`.
fn parse_asn(s: &str) -> Option<i64> {
    let s = s.trim();
    let s = s
        .strip_prefix("AS")
        .or_else(|| s.strip_prefix("as"))
        .unwrap_or(s);
    let digits: String = s.chars().take_while(|c| c.is_ascii_digit()).collect();
    digits.parse().ok()
}

fn is_public_ipv4(ip: &str) -> bool {
    let parts: Vec<u8> = match ip
        .trim()
        .split('.')
        .map(|p| p.parse::<u8>())
        .collect::<Result<Vec<_>, _>>()
    {
        Ok(p) if p.len() == 4 => p,
        _ => return false,
    };
    let (a, b) = (parts[0], parts[1]);
    if a == 10 || a == 127 || a == 0 {
        return false;
    }
    if a == 169 && b == 254 {
        return false;
    }
    if a == 172 && (16..=31).contains(&b) {
        return false;
    }
    if a == 192 && b == 168 {
        return false;
    }
    if a == 100 && (64..=127).contains(&b) {
        return false;
    }
    if a >= 224 {
        return false;
    }
    true
}

pub async fn lookup_ip_info(ip: &str) -> Result<Option<IpInfo>> {
    let key = ip.trim().to_string();
    if key.is_empty() || !is_public_ipv4(&key) {
        return Ok(None);
    }

    {
        let cache = CACHE.lock();
        if let Some(entry) = cache.get(&key) {
            if entry.at.elapsed() < CACHE_TTL {
                return Ok(entry.info.clone());
            }
        }
    }

    let client = reqwest::Client::builder()
        .timeout(PROVIDER_TIMEOUT)
        .user_agent("Alamut/0.1")
        .build()
        .context("build http client")?;

    let mut errors: Vec<String> = Vec::new();

    // Custom endpoint (asip-style) takes precedence when configured.
    if let Some(base) = custom_base() {
        match custom_fetch(&client, &base, &key).await {
            Ok(info) if info.is_useful() => {
                cache_put(&key, &info);
                return Ok(Some(info));
            }
            Ok(_) => errors.push(format!("custom ({}): empty response", base)),
            Err(e) => errors.push(format!("custom ({}): {e:#}", base)),
        }
    }

    for provider in Provider::ALL {
        match provider.fetch(&client, &key).await {
            Ok(info) if info.is_useful() => {
                cache_put(&key, &info);
                return Ok(Some(info));
            }
            Ok(_) => errors.push(format!("{}: empty response", provider.name())),
            Err(e) => errors.push(format!("{}: {e:#}", provider.name())),
        }
    }

    bail!("IP info lookup failed for {key}: {}", errors.join("; "))
}

fn cache_put(key: &str, info: &IpInfo) {
    CACHE.lock().insert(
        key.to_string(),
        CacheEntry {
            info: Some(info.clone()),
            at: Instant::now(),
        },
    );
}

fn custom_base() -> Option<String> {
    std::env::var(ENV_IPINFO_BASE)
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
}

#[derive(Debug, Deserialize)]
struct CustomResponse {
    ip: Option<String>,
    asn: Option<i64>,
    #[serde(rename = "as")]
    as_name: Option<String>,
    country: Option<String>,
}

async fn custom_fetch(client: &reqwest::Client, base: &str, ip: &str) -> Result<IpInfo> {
    let url = format!("{}/{}", base.trim_end_matches('/'), urlencoding_encode(ip));
    let mut request = client.get(&url);
    if let Ok(api_key) = std::env::var(ENV_IPINFO_KEY) {
        let api_key = api_key.trim();
        if !api_key.is_empty() {
            request = request
                .header("X-API-Key", api_key)
                .header("Authorization", format!("Bearer {api_key}"));
        }
    }

    let res = request.send().await.context("custom request")?;
    if !res.status().is_success() {
        bail!("HTTP {}", res.status());
    }
    let raw: CustomResponse = res.json().await.context("custom json")?;
    Ok(IpInfo {
        ip: raw.ip.unwrap_or_else(|| ip.to_string()),
        asn: raw.asn,
        as_name: raw.as_name,
        country: raw.country,
    })
}

fn urlencoding_encode(s: &str) -> String {
    // IPv4 needs no encoding; keep safe for odd inputs.
    let mut out = String::with_capacity(s.len());
    for b in s.bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'.' | b'_' | b'~' => {
                out.push(b as char);
            }
            _ => out.push_str(&format!("%{b:02X}")),
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_asn_strings() {
        assert_eq!(parse_asn("AS15169"), Some(15169));
        assert_eq!(parse_asn("AS15169 Google LLC"), Some(15169));
        assert_eq!(parse_asn("as15169"), Some(15169));
        assert_eq!(parse_asn("Google LLC"), None);
    }

    #[test]
    fn parses_ipwhois() {
        let raw: Value = serde_json::from_str(
            r#"{"success":true,"ip":"8.8.8.8","country":"United States",
                "connection":{"asn":15169,"org":"Google LLC"}}"#,
        )
        .unwrap();
        let info = Provider::IpWhoIs.parse("8.8.8.8", &raw).unwrap();
        assert_eq!(info.asn, Some(15169));
        assert_eq!(info.as_name.as_deref(), Some("Google LLC"));
        assert_eq!(info.country.as_deref(), Some("United States"));
    }

    #[test]
    fn parses_ipapi_co() {
        let raw: Value = serde_json::from_str(
            r#"{"ip":"8.8.8.8","country_name":"United States","asn":"AS15169","org":"GOOGLE"}"#,
        )
        .unwrap();
        let info = Provider::IpApiCo.parse("8.8.8.8", &raw).unwrap();
        assert_eq!(info.asn, Some(15169));
        assert_eq!(info.as_name.as_deref(), Some("GOOGLE"));
    }

    #[test]
    fn parses_ip_api_com() {
        let raw: Value = serde_json::from_str(
            r#"{"status":"success","query":"8.8.8.8","country":"United States",
                "as":"AS15169 Google LLC","asname":"GOOGLE"}"#,
        )
        .unwrap();
        let info = Provider::IpApiCom.parse("8.8.8.8", &raw).unwrap();
        assert_eq!(info.ip, "8.8.8.8");
        assert_eq!(info.asn, Some(15169));
        assert_eq!(info.as_name.as_deref(), Some("GOOGLE"));
    }

    #[test]
    fn provider_errors_surface() {
        let raw: Value = serde_json::from_str(r#"{"success":false,"message":"reserved range"}"#).unwrap();
        assert!(Provider::IpWhoIs.parse("10.0.0.1", &raw).is_err());
        let raw: Value = serde_json::from_str(r#"{"status":"fail","message":"private range"}"#).unwrap();
        assert!(Provider::IpApiCom.parse("10.0.0.1", &raw).is_err());
    }
}
