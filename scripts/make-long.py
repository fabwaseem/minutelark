# SPDX-License-Identifier: AGPL-3.0-only
# Copyright (C) 2026 Waseem Anjum
"""Makes .fixtures/long/: a synthetic two-hour client workshop with four voices,
notes, a summary and tiled synthetic audio. Also five-thousand.db, one meeting of
5,000 lines, for the scrolling test. Run the screenshots once first: their
database gives the schema. Nothing here comes from a real meeting."""
import json, random, shutil, sqlite3, struct, uuid, wave
from pathlib import Path

root = Path(__file__).resolve().parent.parent / ".fixtures"
SAY = {
    "ask": ["Where are we with the data migration?", "Who signs off the budget on your side?", "Can we agree the launch date today?",
        "What happens to the old supplier contract?", "How many people need training before the switch?", "Is there anything that could stop us in March?",
        "Do we have a named owner for the reporting work?", "What did legal say about the retention period?"],
    "tell": ["We moved the first two regions last week and the numbers matched to the penny. The third region is slower because the address data is in a different format, so I would like one more week before we call it finished.",
        "The finance team wants a fixed price for the second phase. They have been burned by day rates before, and the board will not approve an open-ended figure again this year.",
        "I spoke to the warehouse managers on Monday. They are comfortable with the new screens, but they asked for a printed fallback for the first fortnight in case the scanners go down.",
        "The training plan covers forty people in three groups. The first group starts on the second of March, and I will send the calendar invitations as soon as the rooms are confirmed.",
        "Our contract with the old supplier ends on the thirtieth of April. If we slip past that date we pay for another full quarter, which is about eighteen thousand dollars.",
        "Security reviewed the access model and had two comments. Contractors should lose access after ninety days unless somebody renews it, and every export should be logged with a name.",
        "The reports are the part people actually see, so I would rather ship four good ones than twelve that nobody trusts. We can add the rest once the figures have settled.",
        "I compared the two hosting options. The cheaper one saves about six hundred a month, but support closes at five and we run a night shift, so I do not think it is a real saving."],
    "reply": ["Yes.", "Agreed.", "That works for me.", "Good. Let us write that down.", "I can live with that.", "No objection from us.",
        "Let me check with Priya and come back to you by Thursday.", "That is what I was hoping to hear.", "Fair point. We should plan for the slower case.",
        "Can you send me that in writing after the call?"],
}
WHO = [("You", 0), ("Dana Whitcombe", 1), ("Marcus Oyelaran-Featherstonehaugh", 1), ("Priya Raman", 1)]


def build(out, minutes=None, count=None, title="Northgate rollout workshop"):
    random.seed(11)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.unlink(missing_ok=True)
    src = sqlite3.connect(root / "data/shots-light/library.db")
    db = sqlite3.connect(out)
    src.backup(db)
    m = db.execute("SELECT id FROM meetings WHERE source = 'sample'").fetchone()[0]
    for t in ("lines", "notes", "points", "speakers"):
        db.execute(f"DELETE FROM {t}")
    db.execute("DELETE FROM meetings WHERE id <> ?", (m,))
    cols = [r[1] for r in db.execute("PRAGMA table_info(speakers)")]
    who = []
    for i, (name, track) in enumerate(WHO):
        sid = uuid.uuid4().hex
        row = {"id": sid, "meeting_id": m, "name": name, "track": track, "position": i}
        db.execute(f"INSERT INTO speakers({','.join(cols)}) VALUES ({','.join('?' * len(cols))})", [row[c] for c in cols])
        who.append(sid)
    t, last, rows = 1500, None, []
    while (minutes and t < minutes * 60_000 - 20_000) or (count and len(rows) < count):
        kind = random.choices(["ask", "tell", "reply"], [2, 5, 4])[0]
        text = random.choice(SAY[kind])
        if count and len(rows) == 4200:
            text = "Then there is the zeppelin."
        speaker = random.choice([w for w in who if w != last] if random.random() < 0.85 or not last else [last])
        last, words, at = speaker, [], t
        for w in text.split():
            n = 90 + 55 * len(w)
            words.append({"t": w, "s": at, "e": at + n})
            at += n + (320 if w[-1] in ".?" else 30)
        lid = uuid.uuid4().hex
        db.execute("INSERT INTO lines VALUES (?,?,?,?,?,?,?,0)", (lid, m, speaker, t, words[-1]["e"], text, json.dumps(words)))
        rows.append((lid, t, text))
        t = at + random.randint(250, 1400)
    pick = lambda q, n=0: [r for r in rows if q in r[2]][n]
    if minutes:
        for frac, text in ((.03, "Ask about night shift cover"), (.11, "Board needs one fixed figure"), (.24, "Printed fallback, two weeks"),
                           (.38, "Check room bookings before sending invitations, last time two groups were in the same room"), (.52, "Contractors: 90 days"), (.71, "Marked moment"), (.9, "Dana to confirm in writing")):
            db.execute("INSERT INTO notes(id, meeting_id, at_ms, text, created_at) VALUES (?,?,?,?,?)", (uuid.uuid4().hex, m, int(t * frac), text, 0))
        P = [("Key points", "point", "Two of three regions are migrated and match. The third needs one more week.", None, ["first two regions"]),
             ("Key points", "point", "Slipping past 30 April costs another quarter with the old supplier, about $18,000.", None, ["old supplier ends"]),
             ("Decisions", "decision", "The second phase is quoted at a fixed price.", None, ["fixed price"]),
             ("Decisions", "decision", "Launch with four trusted reports and add the rest later.", None, ["four good ones"]),
             ("Decisions", "decision", "Stay with the hosting option that has night support.", None, ["hosting options"]),
             ("Action items", "action", "Send calendar invitations once rooms are confirmed.", "Priya", ["training plan"]),
             ("Action items", "action", "Print the fallback sheets for the first fortnight.", "Marcus", ["warehouse managers"]),
             ("Action items", "action", "Add 90-day expiry for contractor access.", "You", ["Security reviewed"])]
        for i, (sec, kind, text, owner, qs) in enumerate(P):
            ids = [pick(q, k)[0] for q in qs for k in (0, 2)]
            db.execute("INSERT INTO points(id, meeting_id, section, kind, text, owner, done, line_ids, position) VALUES (?,?,?,?,?,?,0,?,?)",
                       (uuid.uuid4().hex, m, sec, kind, text, owner, json.dumps(ids), i))
    db.execute("UPDATE meetings SET duration_ms = ?, title = ?, source = 'recorded' WHERE id = ?", (t, title, m))
    db.execute("UPDATE tags SET name = 'northgate'")
    db.execute("UPDATE people SET name = 'Dana Whitcombe'")
    db.commit()
    db.close()
    return m, t


def audio(folder, ms):
    """Tiles the synthetic meeting, as 16 kHz mono. About 460 MB for two hours."""
    folder.mkdir(parents=True, exist_ok=True)
    for track, name in enumerate(("you", "others")):
        w = wave.open(str(root / f"meeting/{name}.wav"))
        pcm = memoryview(w.readframes(w.getnframes())).cast("h")[::3].tobytes()
        need = ms * 32
        with open(folder / f"track{track}.wav", "wb") as f:
            f.write(struct.pack("<4sI4s4sIHHIIHH4sI", b"RIFF", need + 36, b"WAVE", b"fmt ", 16, 1, 1, 16000, 32000, 2, 16, b"data", need))
            left = need
            while left:
                f.write(pcm[:left]); left -= min(left, len(pcm))


(root / "long.db").unlink(missing_ok=True)
build(root / "five-thousand.db", count=5000, title="All-day workshop")
shutil.rmtree(root / "long", ignore_errors=True)
m, t = build(root / "long/library.db", minutes=121)
audio(root / f"long/audio/{m}", t)
print(m, t // 1000, "s")


def many(out, n=600):
    """A busy year: long names, folders, people and tags."""
    random.seed(5)
    db = sqlite3.connect(out)
    now = db.execute("SELECT max(started_at) FROM meetings").fetchone()[0]
    names = lambda k, xs: [(uuid.uuid5(uuid.NAMESPACE_DNS, k + x).hex, x) for x in xs]
    folders = names("f", [f"{a} {b}" for a in ("Northgate", "Hartwell & Featherstonehaugh LLP", "Brightwater", "Oakfield") for b in ("discovery", "delivery", "steering committee and governance")])
    people = names("p", [f"{a} {b}" for a in ("Ade", "Beatrix", "Christopher", "Ingrid", "Maximiliane") for b in ("Okonkwo-Lindqvist", "Marsh", "Papadopoulos", "Reyes", "Von Hallersleben")])
    tags = names("t", ["budget", "hiring", "legal review", "quarterly planning", "renewal", "risk"])
    db.executemany("INSERT INTO folders VALUES (?,?,0)", folders)
    db.executemany("INSERT INTO people VALUES (?,?)", people)
    db.executemany("INSERT INTO tags VALUES (?,?)", tags)
    kinds = ["Weekly check-in", "Contract renewal and pricing discussion with the procurement team", "Interview", "Stand-up", "Steering committee: programme status, risks, decisions and next quarter"]
    for i in range(n):
        m, s, l = (uuid.uuid4().hex for _ in range(3))
        f = random.choice(folders + [(None, "")])
        db.execute("INSERT INTO meetings(id,title,started_at,duration_ms,folder_id,source,phase,transcript,updated_at) VALUES (?,?,?,?,?,'recorded','ready','final',?)",
                   (m, f"{random.choice(kinds)} {i + 1}", now - i * 14 * 3_600_000 - 3_600_000, random.randint(5, 130) * 60_000, f[0], now))
        db.execute("INSERT INTO speakers(id,meeting_id,track,name,position) VALUES (?,?,1,'Others',0)", (s, m))
        text = random.choice(SAY["tell"])
        db.execute("INSERT INTO lines VALUES (?,?,?,?,?,?,?,0)", (l, m, s, 1000, 9000, text, "[]"))
        for p in random.sample(people, 3):
            db.execute("INSERT INTO meeting_people VALUES (?,?)", (m, p[0]))
        db.execute("INSERT INTO meeting_tags VALUES (?,?)", (m, random.choice(tags)[0]))
        if i % 3 == 0:
            db.execute("INSERT INTO points(id,meeting_id,section,kind,text,owner,done,line_ids,position) VALUES (?,?,'Action items','action',?,?,0,?,0)",
                       (uuid.uuid4().hex, m, "Send the revised schedule and confirm who approves the spend.", random.choice(people)[1], json.dumps([l])))
    db.commit()
    db.close()


build(root / "many.db", count=40, title="Latest workshop")
many(root / "many.db")
