# Resources needed to test the infrastructure

Prices are approximate us-east-1 on-demand; confirm with the AWS Pricing API before a run.

## 1. Accounts and access
| Item | Notes |
| --- | --- |
| The test account (`<account>`, us-east-1) | Shared with `ai-inference-gpu`: separate VPC, cluster name and owner tag; teardown deletes only tagged resources |
| IAM identity to run Terraform | Broad rights (VPC, EKS, IAM, EC2, S3, ECR); used only from your laptop |
| A second, **read-only** role | For leftover checks and cost reports |
| GitHub account | Private repo at release time only |

## 2. Local tools (laptop)
| Tool | Why |
| --- | --- |
| Terraform ≥ 1.10 | Build the infrastructure (tflint and trivy only for our own checks before release) |
| kubectl, helm, kubeconform | Cluster and manifest checks |
| AWS CLI v2 | Run through aws-mcp |
| Python 3, Locust | Load generator and cost model |
| gitleaks | Secret scan before release |

## 3. AWS resources (created by Terraform; confirm against the reviewed `plan`)
| Resource | Size / count | ~ $/hour |
| --- | --- | --- |
| VPC, 2 AZs: public + private subnets | 1 | 0 |
| NAT gateway | 1 (single AZ is enough for a test) | 0.045 + data |
| EKS control plane | 1 cluster | 0.10 |
| `system` node group | Substrate control plane, atenet, LLM gateway, Prometheus (sizes from the dry-run plan) | ~0.20 |
| **`gvisor` node group** (benchmark nodes) | 3 nodes, the same type for every mode (modes A/B run here too) | ~1.21 |
| Load-generator node | 1 × c7i.xlarge, kept apart so it doesn't skew results | 0.18 |
| EBS gp3 | ~6 × 50 GiB root volumes (+ snapshot-cache disk if used) | ~0.03 |
| **S3 bucket for Substrate snapshots** | Substrate's object-store plugin supports S3 | ~0 for a test |
| ECR repositories | agent-sim, loadgen, Substrate images (built with `ko`) | ~0 |
| IAM roles (Pod Identity) | Karpenter, EBS CSI, Substrate snapshot store | 0 |
| Postgres for Substrate | bundled in-cluster first; RDS later if wanted | 0 |
| microVM node group (m8i, nested virtualization) and Auto Mode for the Nitro sandbox | when those classes are benchmarked | per node |
| CloudWatch log group for control-plane logs | short retention | ~0 |

**About $1.80/hour** while the cluster is up, about **$15 for an 8-hour test day**. The scale-out run
(up to ~10 benchmark nodes for the density limit) adds about $2.80/hour for its duration. Destroy after each day.

## 4. Quotas to check in the test account
| Quota | Needed |
| --- | --- |
| Running On-Demand Standard (A, C, D, H, I, M, R, T, Z) instances, vCPU | ≥ 40 for the base run, ≥ 100 for the scale-out run |
| Elastic IPs | 1 (NAT) |
| VPCs per Region | 1 |

## 5. Safety and cost controls
| Control | Notes |
| --- | --- |
| AWS Budget with alert (e.g. $50/month) on the test account | Catches a forgotten cluster |
| Tags on everything: `project=eks-agent-benchmarking`, `auto-delete=never` | Leftover search and cost by tag |
| EKS API endpoint restricted to your IP | No other public endpoints |
| Karpenter NodePool CPU limit | Caps how far a runaway test can scale |
