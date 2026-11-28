//! Server-Sent Events read as they arrive (the HTML standard's `text/event-stream` format), for
//! `hitop send --stream`. No dependencies, so it builds everywhere hitop-core does. Pieces of the
//! body go in as they come off the wire, even cut inside a line or a UTF-8 character; events come
//! out when their blank line has arrived.

/// One event: its type (`message` unless an `event:` line said otherwise), its `data:` lines
/// joined by newlines, and the `id:` it carried, if any.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Event {
    pub event: String,
    pub data: String,
    pub id: Option<String>,
}

/// Turns the bytes of a stream into events.
#[derive(Debug, Default)]
pub struct Parser {
    /// Bytes that don't end a UTF-8 character yet.
    bytes: Vec<u8>,
    /// Text after the last complete line.
    line: String,
    /// The last piece ended with `\r`: a `\n` starting the next one belongs to that line end.
    after_cr: bool,
    started: bool,
    data: Vec<String>,
    event: String,
    id: Option<String>,
}

impl Parser {
    pub fn new() -> Self {
        Self::default()
    }

    /// The events completed by this piece of the stream.
    pub fn push(&mut self, piece: &[u8]) -> Vec<Event> {
        self.bytes.extend_from_slice(piece);
        let text = match std::str::from_utf8(&self.bytes) {
            Ok(t) => {
                let t = t.to_string();
                self.bytes.clear();
                t
            }
            Err(e) if e.error_len().is_none() => {
                // A character cut at the end of the piece: keep its first bytes for the next one.
                let cut = e.valid_up_to();
                let t = String::from_utf8_lossy(&self.bytes[..cut]).into_owned();
                self.bytes.drain(..cut);
                t
            }
            Err(_) => {
                let t = String::from_utf8_lossy(&self.bytes).into_owned();
                self.bytes.clear();
                t
            }
        };
        self.push_text(&text)
    }

    fn push_text(&mut self, text: &str) -> Vec<Event> {
        let mut out = vec![];
        let mut chars = text.chars().peekable();
        if !self.started {
            if chars.peek() == Some(&'\u{feff}') {
                chars.next();
            }
            if chars.peek().is_some() {
                self.started = true;
            }
        }
        for c in chars {
            if self.after_cr {
                self.after_cr = false;
                if c == '\n' {
                    continue;
                }
            }
            match c {
                '\r' => {
                    self.after_cr = true;
                    self.end_line(&mut out);
                }
                '\n' => self.end_line(&mut out),
                c => self.line.push(c),
            }
        }
        out
    }

    fn end_line(&mut self, out: &mut Vec<Event>) {
        let line = std::mem::take(&mut self.line);
        if line.is_empty() {
            // A blank line dispatches the event (nothing when no data line came).
            let data = std::mem::take(&mut self.data);
            let event = std::mem::take(&mut self.event);
            if !data.is_empty() {
                out.push(Event { event: if event.is_empty() { "message".into() } else { event }, data: data.join("\n"), id: self.id.clone() });
            }
            return;
        }
        if line.starts_with(':') {
            return;
        }
        let (field, value) = match line.find(':') {
            Some(at) => (&line[..at], line[at + 1..].strip_prefix(' ').unwrap_or(&line[at + 1..])),
            None => (line.as_str(), ""),
        };
        match field {
            "data" => self.data.push(value.to_string()),
            "event" => self.event = value.to_string(),
            "id" if !value.contains('\0') => self.id = Some(value.to_string()).filter(|v| !v.is_empty()),
            _ => {}
        }
    }
}

/// True for a response the stream should be read as events (`text/event-stream`, any parameters).
pub fn is_event_stream(content_type: &str) -> bool {
    content_type.split(';').next().is_some_and(|t| t.trim().eq_ignore_ascii_case("text/event-stream"))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn all(pieces: &[&[u8]]) -> Vec<Event> {
        let mut p = Parser::new();
        pieces.iter().flat_map(|x| p.push(x)).collect()
    }
    fn ev(event: &str, data: &str, id: Option<&str>) -> Event {
        Event { event: event.into(), data: data.into(), id: id.map(str::to_string) }
    }

    #[test]
    fn events_fields_and_comments() {
        let got = all(&[b": hello\n\ndata: a\ndata:b\n\nevent: delta\nid: 7\ndata: {\"t\":1}\nretry: 10\n\n"]);
        assert_eq!(got, vec![ev("message", "a\nb", None), ev("delta", "{\"t\":1}", Some("7"))]);
    }

    #[test]
    fn every_line_end_and_a_bom() {
        assert_eq!(all(&["\u{feff}data: 1\r\n\r\ndata: 2\r\rdata: 3\n\n".as_bytes()]), vec![ev("message", "1", None), ev("message", "2", None), ev("message", "3", None)]);
    }

    #[test]
    fn pieces_cut_anywhere_give_the_same_events() {
        let stream = "event: x\r\ndata: héllo €\r\n\r\ndata: two\n\n".as_bytes();
        let whole = all(&[stream]);
        assert_eq!(whole.len(), 2);
        for cut in 1..stream.len() {
            assert_eq!(all(&[&stream[..cut], &stream[cut..]]), whole, "cut at {cut}");
        }
        let bytes: Vec<&[u8]> = stream.chunks(1).collect();
        assert_eq!(all(&bytes), whole);
    }

    #[test]
    fn an_unfinished_event_waits_and_an_id_carries_over() {
        let mut p = Parser::new();
        assert!(p.push(b"id: 1\ndata: a\n").is_empty());
        assert_eq!(p.push(b"\ndata: b\n\n"), vec![ev("message", "a", Some("1")), ev("message", "b", Some("1"))]);
        // An empty block, and one with only an event type, dispatch nothing.
        assert!(p.push(b"\n\nevent: x\n\n").is_empty());
    }

    #[test]
    fn event_stream_content_types() {
        assert!(is_event_stream("text/event-stream"));
        assert!(is_event_stream("Text/Event-Stream; charset=utf-8"));
        assert!(!is_event_stream("text/plain"));
        assert!(!is_event_stream("application/x-ndjson"));
    }
}
