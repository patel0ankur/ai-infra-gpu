# Release checklist (private → public)

- [ ] `tests/infra/TEST-PLAN.md` sections 1–6 passed; results saved in `tests/infra/runs/`
- [ ] Benchmark results reproduced at least twice; method and workload parameters published with them
- [ ] No account IDs, ARNs, IPs, keys or internal names anywhere (including git history)
- [ ] Third-party code is not vendored; licenses of anything referenced are noted
- [ ] LICENSE chosen and added; README states cost and how to tear down
- [ ] Amazon open-source / publication approval obtained for the repo and the numbers
- [ ] GitHub repo created **private**, pushed, CI (static checks) green
- [ ] Final review, then switch to public
- [ ] Optional: link from AI on EKS (issue first, per their contribution guide)
