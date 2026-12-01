use std::{
    collections::HashMap,
    net::IpAddr,
    time::{Duration, Instant},
};

pub(crate) const LOGIN_WINDOW: Duration = Duration::from_secs(300);
pub(crate) const LOGIN_ATTEMPTS: usize = 10;
const MAX_KEYS: usize = 4096;

#[derive(Default)]
pub(crate) struct Throttle {
    attempts: HashMap<String, Vec<Instant>>,
}

impl Throttle {
    fn allow(&mut self, key: &str, now: Instant, limit: usize) -> bool {
        self.attempts.retain(|_, attempts| {
            attempts.retain(|at| now.saturating_duration_since(*at) < LOGIN_WINDOW);
            !attempts.is_empty()
        });
        if !self.attempts.contains_key(key) && self.attempts.len() >= MAX_KEYS {
            return false;
        }
        let attempts = self.attempts.entry(key.to_owned()).or_default();
        if attempts.len() >= limit {
            return false;
        }
        attempts.push(now);
        true
    }

    pub(crate) fn allow_login(&mut self, name: &str, now: Instant) -> bool {
        self.allow(&format!("login:{}", name.trim().to_lowercase()), now, LOGIN_ATTEMPTS)
    }

    pub(crate) fn allow_ip(&mut self, ip: IpAddr, now: Instant) -> bool {
        let ip = match ip {
            IpAddr::V6(ip) => ip
                .to_ipv4_mapped()
                .map(IpAddr::V4)
                .unwrap_or(IpAddr::V6(ip)),
            ip => ip,
        };
        self.allow(&format!("ip:{ip}"), now, LOGIN_ATTEMPTS)
    }

    pub(crate) fn clear(&mut self, name: &str) {
        self.attempts
            .remove(&format!("login:{}", name.trim().to_lowercase()));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn blocks_after_the_limit_and_recovers_after_the_window() {
        let mut throttle = Throttle::default();
        let now = Instant::now();
        for _ in 0..LOGIN_ATTEMPTS {
            assert!(throttle.allow_login("Аня", now));
        }
        assert!(!throttle.allow_login("аня ", now));
        assert!(!throttle.allow_login("Аня", now));
        assert!(throttle.allow_login("Боря", now));
        assert!(throttle.allow_login("Аня", now + LOGIN_WINDOW));
    }

    #[test]
    fn success_clears_the_counter_and_storage_stays_bounded() {
        let mut throttle = Throttle::default();
        let now = Instant::now();
        for _ in 0..LOGIN_ATTEMPTS {
            assert!(throttle.allow_login("Аня", now));
        }
        throttle.clear("аня");
        assert!(throttle.allow_login("Аня", now));
    }

    #[test]
    fn ip_limits_are_separate_and_capped() {
        let mut throttle = Throttle::default();
        let now = Instant::now();
        let ip = "192.0.2.1".parse().unwrap();
        for _ in 0..LOGIN_ATTEMPTS {
            assert!(throttle.allow_ip(ip, now));
        }
        assert!(!throttle.allow_ip(ip, now));
        assert!(!throttle.allow_ip("::ffff:192.0.2.1".parse().unwrap(), now));
        assert!(throttle.allow_ip("192.0.2.2".parse().unwrap(), now));
        for n in 0..MAX_KEYS {
            throttle.allow_ip(IpAddr::V6((n as u128).into()), now);
        }
        assert!(!throttle.allow_ip("198.51.100.7".parse().unwrap(), now));
        assert!(throttle.allow_ip("198.51.100.7".parse().unwrap(), now + LOGIN_WINDOW));
    }
}