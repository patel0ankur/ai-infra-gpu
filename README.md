# AI Infra on GPUs

Hands-on guides for running AI workloads on AWS GPUs. Each folder is one topic: open its guide (served as a web page) and follow along, and the project files the guide uses are in the same folder.

| # | Topic | Guide | What you build |
|---|---|---|---|
| 1 | [dlami-gpu-dev-environment](dlami-gpu-dev-environment/) | [open guide](https://patel0ankur.github.io/ai-infra-gpu/dlami-gpu-dev-environment/guide.html) | A Python, PyTorch and Docker GPU dev environment on one EC2 GPU instance |
| 2 | [eks-gpu-llm-inference](eks-gpu-llm-inference/) | [open guide](https://patel0ankur.github.io/ai-infra-gpu/eks-gpu-llm-inference/guide.html) | An LLM served by vLLM on EKS GPUs behind Envoy Gateway, with GPU monitoring |
| 3 | [eks-rag-pipeline](eks-rag-pipeline/) | [open guide](https://patel0ankur.github.io/ai-infra-gpu/eks-rag-pipeline/guide.html) | A RAG pipeline with Amazon S3 Vectors on the cluster from topic 2 |
| 4 | [eks-agent-benchmarking](eks-agent-benchmarking/) | [open guide](https://patel0ankur.github.io/ai-infra-gpu/eks-agent-benchmarking/guide.html) | A cost benchmark of ways to run AI agents on EKS |

Topic 3 needs the cluster from topic 2. Topics 1, 2 and 4 stand alone.

## Other folders

| Folder | What |
|---|---|
| [guide-src/](guide-src/) | Sources the `guide.html` files are built from (for authors only) |
| [notes/](notes/) | Research notes |

## Rebuilding the guides

Edit `guide-src/<guide>/GUIDE.md`, then run (needs pandoc and python3):

```bash
python3 guide-src/build.py          # all guides
python3 guide-src/build.py rag      # one guide: eks | rag | dlami
```

The agent benchmarking guide is built from its README: `python3 eks-agent-benchmarking/docs/build_readme.py`.
