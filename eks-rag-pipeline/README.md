# RAG pipeline on Amazon EKS GPUs with Amazon S3 Vectors

**Step-by-step guide with diagrams and real results:** [open the guide](https://patel0ankur.github.io/ai-infra-gpu/eks-rag-pipeline/guide.html).

Answer questions from your own documents with Retrieval-Augmented Generation (RAG):

```text
Index (auto):   S3 upload/delete → EventBridge → SQS → rag-indexer: chunks → embeddings (GPU) → Amazon S3 Vectors
Ask (each):     question → cache? → rewrite into sub-queries → hybrid search (S3 Vectors + BM25) → rerank (GPU) → Qwen2.5-3B on vLLM (GPU) → quote + answer + citations
```

Both models share the same NVIDIA A10G GPUs with time-slicing. Builds on the EKS GPU cluster from
[eks-gpu-llm-inference](../eks-gpu-llm-inference).

## Repository layout

| Path | What |
| --- | --- |
| [`docs/`](docs/) | Sample documents (`milo.txt`, `pawsome-cafe.txt`, `riverside-dog-park.txt`, `elm-street-vet.txt`), uploaded to the documents bucket |
| [`cfn/rag-storage.yaml`](cfn/rag-storage.yaml) | S3 documents bucket, S3 Vectors bucket `rag-vectors` + index `docs` (384, cosine), S3 → EventBridge → SQS `rag-ingest` (+ DLQ), ECR repos `rag-indexer` and `rag-api`, IAM roles for `rag-indexer` / `rag-api` via EKS Pod Identity |
| [`k8s/gpu-sharing/nvdp-time-slicing-values.yaml`](k8s/gpu-sharing/nvdp-time-slicing-values.yaml) | NVIDIA device plugin values: time-slicing, each GPU advertised as 3 |
| [`k8s/gpu-sharing/llm-shared-gpu-patch.yaml`](k8s/gpu-sharing/llm-shared-gpu-patch.yaml) | Patch for the existing vLLM Deployment: 60% GPU memory, smaller CPU/RAM requests, one replica per GPU node |
| [`k8s/00-namespace.yaml`](k8s/00-namespace.yaml) | Namespace `rag` |
| [`k8s/models/01-embedder.yaml`](k8s/models/01-embedder.yaml) | Embedding model `BAAI/bge-small-en-v1.5` on vLLM (15% GPU memory, one per GPU node), ClusterIP Service `embedder:8000` |
| [`indexer/`](indexer/) | rag-indexer (Python, boto3): reconcile at start-up, then index/delete one file per S3 event |
| [`k8s/indexer/rag-indexer.yaml`](k8s/indexer/rag-indexer.yaml) | ServiceAccount + Deployment (1 Pod, system node, no port, read-only root FS); rendered with `envsubst` |
| [`rag-api/`](rag-api/) | FastAPI: `/v1/search`, `/v1/ask`, `/v1/stats`. Query rewriting with iterative multi-hop retrieval, hybrid search (S3 Vectors + in-memory BM25, RRF), reranking, quote-then-answer prompt, cited-only citations, "I don't know" below rerank 0.05, answer/embedding/rewrite caches |
| [`k8s/rag-api/rag-api.yaml`](k8s/rag-api/rag-api.yaml) | ServiceAccount, Deployment (2 replicas), ClusterIP Service, PDB; rendered with `envsubst` |
| [`k8s/llm/`](k8s/llm/) | Patches: shared vLLM Qwen2.5-0.5B → 3B, and chat-api's `LLM_MODEL` |
| [`k8s/models/02-reranker.yaml`](k8s/models/02-reranker.yaml) | Reranker `BAAI/bge-reranker-base` on vLLM (15% GPU memory, one per GPU node), ClusterIP Service `reranker:8000` (`/v1/rerank`) |

## Step 1: share each GPU three ways

```bash
helm upgrade --install nvdp nvdp/nvidia-device-plugin --version 0.20.1 \
  -n nvidia-device-plugin -f k8s/gpu-sharing/nvdp-time-slicing-values.yaml --wait
kubectl -n ai patch deployment llm --type strategic --patch-file k8s/gpu-sharing/llm-shared-gpu-patch.yaml
kubectl -n ai rollout status deploy/llm --timeout=10m
```

## Step 2: embedding model

```bash
kubectl apply -f k8s/00-namespace.yaml
kubectl -n rag create secret generic rag-models-key --from-literal=key="$(openssl rand -hex 32)"
kubectl apply -f k8s/models/01-embedder.yaml
kubectl -n rag rollout status deploy/embedder --timeout=10m
```

## Step 3: reranker

```bash
kubectl apply -f k8s/models/02-reranker.yaml
kubectl -n rag rollout status deploy/reranker --timeout=10m
```

## Step 4: storage and IAM (CloudFormation)

```bash
cfn-lint cfn/rag-storage.yaml
aws cloudformation create-stack --stack-name ai-inference-gpu-rag-storage --region us-east-1 \
  --template-body file://cfn/rag-storage.yaml --capabilities CAPABILITY_IAM \
  --tags Key=auto-delete,Value=never Key=project,Value=eks-rag-pipeline
aws cloudformation wait stack-create-complete --stack-name ai-inference-gpu-rag-storage --region us-east-1
```

## Step 5: documents

```bash
aws s3 cp docs/ s3://rag-documents-<account>-us-east-1/ --recursive --content-type "text/plain; charset=utf-8"
```

Chunking rule: one chunk per `## section`, at most 200 tokens (bge-small tokens), cut at sentence ends, ~30 tokens overlap → 15 chunks.

## Step 6: automatic indexing

```bash
aws cloudformation deploy --stack-name ai-inference-gpu-rag-storage --region us-east-1 \
  --template-file cfn/rag-storage.yaml --capabilities CAPABILITY_IAM \
  --tags auto-delete=never project=eks-rag-pipeline

export REG=<account>.dkr.ecr.us-east-1.amazonaws.com
aws ecr get-login-password --region us-east-1 | docker login --username AWS --password-stdin $REG
docker buildx build --platform linux/amd64 -t $REG/rag-indexer:v1 --push indexer/

export INDEXER_IMAGE=$REG/rag-indexer:v1 AWS_REGION=us-east-1 \
       DOCS_BUCKET=rag-documents-<account>-us-east-1 \
       QUEUE_URL=https://sqs.us-east-1.amazonaws.com/<account>/rag-ingest
envsubst < k8s/indexer/rag-indexer.yaml | kubectl apply -f -
kubectl -n rag logs deploy/rag-indexer -f
```

From then on, any `aws s3 cp` / `aws s3 rm` in the documents bucket is indexed or removed within ~2 seconds.

## Step 7: rag-api

```bash
kubectl -n ai patch deployment llm --type strategic --patch-file k8s/llm/llm-qwen-3b-patch.yaml
kubectl -n ai patch deployment chat-api --type strategic --patch-file k8s/llm/chat-api-model-patch.yaml
kubectl -n ai rollout status deploy/llm --timeout=15m

kubectl -n rag create secret generic rag-llm-key \
  --from-literal=key="$(kubectl -n ai get secret llm-api-key -o jsonpath='{.data.key}' | base64 -d)"
docker buildx build --platform linux/amd64 -t $REG/rag-api:v4 --push rag-api/
RAG_API_IMAGE=$REG/rag-api:v4 AWS_REGION=us-east-1 \
  envsubst '${RAG_API_IMAGE} ${AWS_REGION}' < k8s/rag-api/rag-api.yaml | kubectl apply -f -

kubectl -n rag port-forward --address 127.0.0.1 svc/rag-api 18080:80
curl -s -X POST localhost:18080/v1/ask -H 'Content-Type: application/json' -d '{"question":"Who is Milo'\''s vet?"}'
```

## Step 8: production improvements

```bash
aws cloudformation deploy --stack-name ai-inference-gpu-rag-storage --region us-east-1 \
  --template-file cfn/rag-storage.yaml --capabilities CAPABILITY_IAM \
  --tags auto-delete=never project=eks-rag-pipeline        # rag-api role: + s3vectors:ListVectors
docker buildx build --platform linux/amd64 -t $REG/rag-api:v9 --push rag-api/
kubectl -n rag set image deploy/rag-api api=$REG/rag-api:v9
curl -s localhost:18080/v1/stats
```

Toggles: `HYBRID`, `REWRITE` (true/false), `MAX_SUBQUERIES`, `PER_SUBQUERY`, `MAX_PASSAGES`, `CACHE_TTL_S`, `CORPUS_REFRESH_S`.

Work in progress: code is added step by step.
