# ADR-004: Link similar stories using the model's description, not the raw text

- **Status:** Accepted
- **Date:** 2026-12-01

## Context
The key demo moment is linking an email, a help-desk call and a Teams message that share no domain or phone number, only the same story.

## Experiment (2026-12-01)
We compared every cross-channel pair in the test set.

| Method | Same-campaign pairs | Different-campaign pairs |
|---|---|---|
| Raw-text embeddings (`nomic-embed-text`) | 0.67–0.74 | up to 0.81 |
| TF-IDF | 0.017–0.058 | up to 0.094 |

In both cases unrelated pairs scored higher than related ones, so no threshold could separate them.

## Decision
- The model extracts a short **pretext** (the cover story), the **requested action** and the **claimed identity**.
- Only that text is embedded.
- A story link also requires:
  - the two reports are at most 4 hours apart;
  - the targeted department is the same;
  - both reports are medium risk or higher.
- Story links are *suggested*; an analyst confirms or rejects them. Exact shared indicators link automatically.

## Consequences
- Linking quality depends on the model's extraction. It is measured as pairwise precision and recall, including the wrong-link rate.
- Rejected links are remembered and never suggested again.
