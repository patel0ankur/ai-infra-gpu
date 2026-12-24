# Infrastructure test plan (must pass before the repo goes public)

Run in a non-production test account. Record the output of every check in `tests/infra/runs/<date>/`.

## 1. Static checks (no AWS calls)
| Check | Command | Pass |
| --- | --- | --- |
| Format / validate | `terraform fmt -check -recursive`; `terraform validate` | clean |
| Lint | `tflint --recursive` | 0 errors |
| Security scan | `trivy config terraform` | no HIGH/CRITICAL, or each one justified |
| Security scan | `trivy config kubernetes/ modes/` | no HIGH/CRITICAL, or each one justified |
| K8s manifests | `kubeconform -strict kubernetes/ modes/` | valid |
| Secrets / account IDs | `git grep -nE '[0-9]{12}'` and `gitleaks detect` | none |

## 2. Fresh deploy (clean account, from zero)
| Check | Pass |
| --- | --- |
| `terraform plan` reviewed: only expected resources | yes |
| `terraform apply` completes in one run, no manual steps; every resource tagged | yes |
| Nodes Ready in every node group; Substrate components Running | yes |
| Counter demo: suspend → snapshot in S3 → resume, count continues (gVisor, microVM, Nitro sandbox) | yes |
| No public endpoints: only the EKS API (restricted to your IP) | yes |

## 3. Smoke tests per mode
| Check | Pass |
| --- | --- |
| Mode A: 10 sessions, state survives every turn | yes |
| Mode B: 10 sessions, cold start recorded, state loss detected | yes |
| Mode C: `agent-sim` actors suspend and resume with state, on each sandbox class | yes |
| Load generator runs a 5-minute short run; results file written | yes |

## 4. Repeatability
| Check | Pass |
| --- | --- |
| Same short run twice: headline numbers within 10% | yes |
| `terraform plan` on a running cluster: no changes (no drift) | yes |

## 5. Teardown
| Check | Pass |
| --- | --- |
| `terraform destroy` completes in one run | yes |
| Tag search finds nothing left: EC2, EBS, ENIs, LBs, NAT, EIPs, S3, ECR, log groups | none |
| No leftovers: EC2, EBS volumes, ENIs, load balancers, NAT gateways, EIPs, log groups (tag search) | none |
| Cost of the whole test run noted (Cost Explorer, by tag) | recorded |

## 6. Someone else can run it
A second person (or a fresh clone on a clean machine) follows only the README and gets through 2–5.
