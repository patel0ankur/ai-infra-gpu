# Step 2: Platform installer review (read only)

Source: `third_party/eks-agent-substrate`, tag **v2.0.0** (commit `aba48c2796779dad20a0f264f418a45e0fd4ae6f`, 2026-11-16), Apache-2.0.
Nothing was built or run.

## 1. What runs on the laptop

| Piece | What it does |
| --- | --- |
| `native/install.sh` | Launcher only: checks Go ≥ 1.27, runs `make build`, starts the installer. Makes no AWS or Kubernetes calls |
| `substrate-eks` (Go wizard) | Every install step. `--dry-run` walks every screen with simulated commands and touches nothing in AWS |
| `setup-aws` (Go, AWS SDK) | Creates and deletes the AWS side: VPC, cluster, node groups, buckets, roles, ECR, RDS, teardown, inventory |
| Fetches | The Substrate source at `SUBSTRATE_TAG` (v1.0.0) from GitHub, to run upstream's `ate-setup`; your public IP from `checkip.amazonaws.com` (for the API access range) |
| Images | Prebuilt Substrate images from `ghcr.io/agent-substrate/substrate` |

It changes Substrate for EKS with a kustomize Component plus one Go patch (`native/deploy/eks`). `patches/` holds the
same change as one reference patch, and a CI parity test keeps the two identical. The changes are: S3 instead of GCS
using the SDK credential chain (Pod Identity), the AL2023 image credential provider paths, atelet only on the worker
node groups, and no GKE `PodMonitoring`. These match the gaps found in `substrate-review.md` section 4.

## 2. What it creates in AWS (defaults, before our settings)

| Resource | Default |
| --- | --- |
| VPC | **`192.168.0.0/16`** (fixed), 3 public + 3 private /19 subnets, **one** NAT gateway |
| EKS | Kubernetes 1.37, **Auto Mode on**, API endpoint public but limited to your IP (`EKS_PUBLIC_ACCESS_CIDRS=auto`) |
| Node groups | `system` 2 × m8i.xlarge; `gvisor` 2 × m8i.2xlarge; `microvm` 2 × m8i.2xlarge (nested virtualization), only for the classes chosen |
| Data | S3 snapshot bucket (TLS-only policy); RDS PostgreSQL 18.3 db.t4g.medium, 20 GB, single AZ, 1-day backups, no deletion protection; logins in Secrets Manager |
| Other | ECR repos for demo images; Pod Identity roles; Bedrock LLM gateway plugin (on by default, profile `us.anthropic.claude-haiku-5-5`) |

## 3. Staying clear of `ai-inference-gpu` (same account)

| Check | Result |
| --- | --- |
| Address range | 192.168.0.0/16 vs the other VPC's 10.0.0.0/16: no overlap (not that they are connected) |
| Names | Our cluster is `agent-bench`; every name is derived from the cluster name |
| **Owner tag** | Every resource gets `agent-substrate-on-eks/deployment = <cluster>.<region>` (`agent-bench.us-east-1`) |
| **Teardown** | Deletes only resources carrying **this** deployment's owner tag; a resource with a matching name but another owner (or one in a CloudFormation stack) is refused, not deleted. An inventory then fails if anything with the tag is left |
| RDS / S3 deletes | S3 deletes pass `ExpectedBucketOwner` (this account only) |
| Confirmation | The wizard's teardown asks you to type the cluster name |

`ai-inference-gpu` resources carry no such tag, so teardown cannot select them.

## 4. IAM it creates

AWS managed policies only on the roles EKS needs: `AmazonEKSClusterPolicy`, `AmazonEKSComputePolicy` (Auto Mode),
`AmazonEKSWorkerNodePolicy` / `AmazonEKSWorkerNodeMinimalPolicy`, `AmazonEC2ContainerRegistryReadOnly`,
`AmazonEBSCSIDriverPolicy`. Its own inline policies are scoped to its resources; the only `"Resource": "*"` is
`ecr:GetAuthorizationToken` (which has no resource-level form). Auto Mode statements are conditioned on EKS request tags.
No `AdministratorAccess`, no access keys.

## 5. How we use it

Reference only (decision 2026-11-17: everything is Terraform). We reuse its EKS changes to Substrate (section 1) in
our own kustomize component, with credit, and its teardown ideas (owner tag, leftover inventory) in our test plan.

## 6. Notes

- The Bedrock LLM gateway plugin is on by default; it needs model access for the Claude Haiku profile in the account.
  We can leave it off until step 7.
- RDS has no deletion protection and 1-day backups: fine for a test cluster we destroy daily.
- Use `--redact` for every screenshot so the account ID never appears.
