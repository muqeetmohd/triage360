# Writing held-out test cases

Please write your cases **without** reading `backend/triage360/pipeline/rules.py`, `assess.py` (the prompt) or the existing seed data. The point is to test the system on reports its builder did not write.

Aim for about 10 cases each:
- **3–4 attacks**, at least one of them with no link, no attachment and no obvious keywords;
- **3–4 legitimate reports that look suspicious** (hard negatives);
- **1–2 cross-channel pairs:** the same attack reported by email and by a help-desk call, or by Teams and a call;
- **1 unclear report** with too little detail to judge.

Use only fictional people from `data/seed/org.json`, fictional domains, and phone numbers in the 555 range. Write links defanged: `hxxps://example[.]com`.

## Format

Add your records to new files `data/testset/heldout_<yourname>_emails.json`, `..._tickets.json` and `..._teams.json`, using the same fields as the seed files. Use IDs from your own range so they never clash:
- Pradyumna: `E-5xx`, `H-5xx`, `T-5xx`
- Swathi: `E-6xx`, `H-6xx`, `T-6xx`

Then add one line per record to `data/testset/heldout_labels.json`:

```json
{"E-501": {"malicious": true, "campaign": "P1", "min_risk": "medium", "tags": ["normal"], "author": "pradyumna"}}
```

- `malicious`: `true`, `false`, or `null` when unclear.
- `campaign`: give the same code to reports that belong to one attack (`P1`, `P2`, … or `S1`, …), or `null`.
- `min_risk`: the lowest risk you would accept for an attack.
- `tags`: any of `normal`, `hard_negative`, `prompt_injection`, `missing_context`, `sensitive_data`, `cross_channel`.

Tell Abdul when your file is ready. The held-out set is scored separately and reported next to the main set.
