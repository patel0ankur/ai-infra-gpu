<div class="hero">
<div class="kicker">Hands-on guide<span class="sep"></span><span class="grp">AWS · EKS · GPU · RAG · S3 Vectors</span></div>
<div class="hero-title">Build a RAG pipeline on EKS GPUs with Amazon S3 Vectors</div>
<p class="hero-lede">Teach an LLM to answer from <strong>your own documents</strong>. You will ingest documents from S3, split and enrich them into chunks, turn each chunk into numbers that capture its meaning, and store them in <strong>Amazon S3 Vectors</strong>. At question time you find the closest chunks, <strong>rerank</strong> them, and give the best ones to the model, which answers with <strong>citations</strong>. All three models run on the <strong>two NVIDIA A10G GPUs</strong>, shared between them. Every step explains <strong>why</strong> it exists and shows the real results.</p>
<div class="cta-row"><a class="btn primary" href="01-concepts.html">Start with the concepts →</a><a class="btn" href="#architecture">See the architecture</a></div>
<div class="stats">
<div class="stat"><b>3 models</b><span>sharing 2 × A10G GPUs</span></div>
<div class="stat"><b>384 numbers</b><span>per chunk (bge-small)</span></div>
<div class="stat"><b>S3 Vectors</b><span>serverless vector store</span></div>
<div class="stat"><b>Cents</b><span>for S3 Vectors on top of the cluster</span></div>
</div>
</div>

<div class="panel">
<div class="panel-head">Before you start</div>
<ul class="checklist">
<li>The EKS GPU cluster from the <strong>EKS GPU LLM guide</strong>, running: 2 × g5.xlarge, vLLM with Qwen2.5-0.5B, the Envoy gateways and monitoring</li>
<li>AWS CLI, <code>kubectl</code>, <code>helm</code>, <code>jq</code>, <code>envsubst</code>, Docker with <code>buildx</code></li>
<li>No prior knowledge of RAG, embeddings or vector databases: Part 1 explains every term before any code</li>
<li>The project files in <code>eks-rag-pipeline/</code>, next to this guide</li>
</ul>
<p><strong>Cost:</strong> the cluster itself is ~$2.40/hour with both GPU nodes. S3 Vectors charges per GB stored and per query; a few hundred 384-number vectors cost <strong>well under $1</strong> for the whole guide.</p>
</div>

# Architecture

Two separate flows. **Ingestion** (grey, A–C) happens once, or again when the documents change. **Answering a question** (green, 1–5) happens on every request.

<figure class="arch-figure" id="architecture-diagram" data-note="Grey A–C: ingestion, once · green 1–5: every question">
<div class="arch-embed"></div>
<figcaption>All compute runs in the existing EKS cluster: the RAG code on the CPU nodes, all three models on the GPU nodes. Documents and vectors live in S3.</figcaption>
</figure>

| # | Step | What happens |
| --- | --- | --- |
| A | Ingest | The **rag-indexer** Job reads the documents from the **S3 bucket** `rag-documents` |
| B | Chunk, enrich, embed | It splits them into **chunks**, adds **metadata** (title, section, document ID, chunk number), and gets an **embedding** (384 numbers) for each chunk from the embedding model on a GPU |
| C | Store | It writes each vector with its metadata and text into the **S3 Vectors** index |
| 1 | Ask | The client sends a question to **rag-api** |
| 2 | Embed the question | rag-api turns the question into 384 numbers with the **same** embedding model |
| 3 | Retrieve | S3 Vectors returns the **10 closest chunks** by meaning: fast but rough |
| 4 | Rerank | The **reranker** reads the question with each of the 10 chunks and scores them more precisely; rag-api keeps the **best 3** |
| 5 | Generate | rag-api puts the 3 chunks, numbered, and the question in one prompt; **Qwen2.5** answers only from them and cites them as `[1]`, `[2]`, `[3]`; rag-api returns the answer with the **citations** |

| Piece | Runs on | Why it's there |
| --- | --- | --- |
| **S3 bucket** `rag-documents` | AWS | Where source documents live; ingestion reads from it |
| **Embedding model** (`BAAI/bge-small-en-v1.5` on vLLM) | GPU, 15% of memory | Turns text into vectors; small (33M parameters) and fast |
| **Reranker** (`BAAI/bge-reranker-base` on vLLM) | GPU, 15% of memory | Re-sorts retrieved chunks more accurately (278M parameters) |
| **LLM** (Qwen2.5-3B on vLLM; the EKS guide’s 0.5B, upgraded in Step 7) | GPU, 60% of memory | Writes the answer from the best chunks |
| **GPU time-slicing ×3** (NVIDIA device plugin) | GPU nodes | Lets three models share each A10G |
| **rag-indexer** Job and **rag-api** Deployment | CPU nodes | The RAG logic: ingest, chunk, enrich, embed, store, retrieve, rerank, prompt, cite |
| **Amazon S3 Vectors** | AWS, serverless | The vector database: stores vectors and finds the nearest ones; nothing to run or size |
| **EKS Pod Identity** (IAM in CloudFormation) | — | Pods get permission to S3 and S3 Vectors without access keys |

# What RAG Is

An LLM only knows what it learned during training. It has never seen **your** documents, so it either can't answer questions about them or, worse, makes up a confident answer (a hallucination).

**RAG (Retrieval-Augmented Generation)** works like an **open-book exam**: before answering, look up the right pages, then answer from them.

| | Without RAG | With RAG |
| --- | --- | --- |
| The model sees | Only the question | The question **plus the relevant parts of your documents** |
| Knows your documents | No | Yes, the parts that were found |
| When the answer isn't in the documents | Often guesses | Says the documents don't contain it |
| Shows where the answer came from | No | Yes, returns the source files |
| Update the knowledge | Retrain the model | Re-index the documents (minutes) |

The name describes the three steps on every question:

<figure class="arch-figure" id="rag-steps-diagram" data-note="The three steps on every question">
<div class="svg-embed" data-src="rag-three-steps.svg"></div>
<figcaption>Retrieve finds the right chunks, Augment puts them in the prompt, Generate writes the answer from them and cites them. (Illustration; real scores come later in the guide.)</figcaption>
</figure>

Why not simply paste **all** the documents into the prompt? They usually don't fit (our Qwen reads at most 4,096 tokens at once), long prompts are slow and cost more GPU time, and a small model gets confused by lots of unrelated text. So RAG **searches first** and sends only the few pieces that matter.

Everything that follows exists to make **Retrieve** work well. If the wrong chunks are found, even a perfect LLM gives a wrong answer.

# Chunking

**Chunking** cuts each document into small pieces called **chunks**, in this guide **one chunk per section**, at most **200 tokens** (about a paragraph; a **token** is roughly ¾ of a word). Each chunk is searched on its own.

Why not keep whole documents? Two reasons:

* **Precision:** a 20-page document is about many things. If it's one block, search can only say "this document is somewhat related". With chunks, search can return *the* paragraph that answers the question.
* **Prompt size:** the LLM's prompt has a size limit (4,096 tokens for our Qwen), and long prompts are slower. Three small chunks fit easily; three whole documents don't.

<figure class="arch-figure" id="chunking-diagram" data-note="A real document from this guide, chunked">
<div class="svg-embed" data-src="chunking.svg"></div>
<figcaption>Drawn to scale from the real token counts (Step 5). Shaded strip: sentences that appear in two chunks.</figcaption>
</figure>

| Chunk size | Good | Bad |
| --- | --- | --- |
| Too small (a sentence) | Very precise matches | Loses context: "He won't touch it." Who? Touch what? |
| Too big (a whole page) | Lots of context | Mixed topics match weakly; wastes prompt space |
| Middle (a paragraph or two) | Usually the best start | Tune it by testing real questions |

# Embeddings

Computers can't compare meanings directly, but they can compare numbers. An **embedding model** reads a text and outputs an **embedding**: a fixed-length list of numbers (a <strong><span class="gloss">vector</span></strong>) that represents its meaning.

The rule that makes everything work: **texts with similar meaning get similar numbers**, even when they share no words.

A made-up example with only 3 numbers per text. Real models use hundreds, and their numbers have no names; here each number is labelled so you can see the idea:

| Text | about food | about dogs | about computers | |
| --- | --- | --- | --- | --- |
| "Milo eats chicken every morning" | **0.90** | **0.80** | 0.02 | |
| "My dog loves meat for breakfast" | **0.88** | **0.75** | 0.03 | very close: same meaning |
| "Milo goes for a walk in the park" | 0.10 | **0.85** | 0.01 | same dog, different topic |
| "The GPU runs the LLM" | 0.02 | 0.01 | **0.95** | far: unrelated |

Drawn as a map with just two of those directions:

<figure class="arch-figure" id="embedding-map" data-note="Similar meaning = close together">
<div class="svg-embed" data-src="embedding-map.svg"></div>
<figcaption>The question lands next to the two food sentences, so those are the ones retrieved.</figcaption>
</figure>

| Fact | For this guide |
| --- | --- |
| Model | `BAAI/bge-small-en-v1.5`: small (33M parameters), English, runs on the GPU with vLLM |
| **Dimension** (numbers per vector) | **384**. Every vector in one index must have the same dimension |
| Same model for chunks and questions | **Required.** Vectors from different models are like coordinates on different maps |
| An embedding model doesn't write text | It only measures meaning. Qwen writes the answer |

How close are two vectors? **Cosine similarity** measures whether they point the same way: **1** = same meaning, **0** = unrelated. S3 Vectors reports **cosine distance** instead: 1 − similarity, so **0 = same meaning** and **smaller is closer**.

# Vector Index

You now have **one vector per chunk** (384 numbers each): about 10–20 for our 3 sample documents, millions in large systems. A **vector index** stores them and answers one question fast: *"which stored vectors are closest to this one?"*

This guide uses **Amazon S3 Vectors**:

| | Amazon S3 Vectors |
| --- | --- |
| What it is | A managed AWS service: a **vector bucket** containing **vector indexes** |
| Where vectors live | In S3, so they survive Pod restarts and redeploys |
| Shared by many Pods | Yes, every rag-api replica queries the same index |
| Access control | IAM permissions per action (put, query, delete) |
| Cost | Pay per GB stored and per query; nothing idle to pay for |
| Speed | Tens to ~100 ms per query (a network call) |

Each stored vector has three parts:

<figure class="arch-figure" id="vector-record" data-note="What one stored vector looks like">
<div class="svg-embed" data-src="vector-record.svg"></div>
<figcaption>Search compares only the vector; the key and metadata come back with each result.</figcaption>
</figure>

# Ingestion and Enrichment

**Ingestion** is the pipeline that runs the previous steps for every document: read it from where it lives, **chunk** it, add labels, **embed** each chunk, and **store** the vectors in the vector index. Here it's a small always-on Pod, **rag-indexer**: a file dropped into the **S3 bucket** is searchable about 2 seconds later, and a deleted file disappears from search.

**Enrichment** adds **metadata** to every chunk before it's stored. The text alone isn't enough to cite or filter:

| Metadata field | Example | Used for |
| --- | --- | --- |
| `source` | `milo.txt` | Citations: which file the answer came from |
| `title` | `All about Milo` | Readable citations |
| `section` | `Food` | Pointing to the exact part of the document |
| `chunk` | `2` | The unique key `milo.txt#2`; re-indexing a document replaces its old chunks |
| `etag` | `6f2766fe…` | The file's fingerprint: tells whether the file changed since it was indexed |
| `text` | "Milo eats chicken every morning and rice at night…" | Putting the original words back into the prompt (a vector can't be turned back into text) |

# RAG as a Library

Putting the indexing side together in one picture. Think of setting up a library:

<figure class="arch-figure" id="library-analogy" data-note="The library analogy">
<div class="svg-embed" data-src="library-analogy.svg"></div>
<figcaption>Every term from the previous sections is one box in this library.</figcaption>
</figure>

> **Note:** new books (`milo.txt`) are **ingested** by the rag-indexer: cut into sections (**chunks** of up to 200 tokens) and **enriched** with labels (`source`, `section: Food`, `chunk: 2`). Each section gets a meaning code (its **embedding**, made by `bge-small-en-v1.5` on the GPU), and the code is a row of 384 numbers (a **vector**). All the codes go into a catalogue sorted by meaning (the **vector index**, `docs` in S3 Vectors). Ask "What does Milo eat?", and the catalogue sends you straight to the Food section of `milo.txt`.

# Query Embedding and Semantic Retrieval

At question time, the question goes through the **same embedding model** as the chunks. This **query embedding** is 384 numbers in the same "map" as the chunk vectors. The vector index then returns the **top-k** closest chunks (k = 3 here).

<figure class="arch-figure" id="query-retrieval" data-note="Question → numbers → nearest chunks">
<div class="svg-embed" data-src="query-retrieval.svg"></div>
<figcaption>Illustration; real distances come later in the guide.</figcaption>
</figure>

This is **semantic retrieval**: matching by **meaning and context**, not exact words. The embedding model reads each word together with the words around it, so "Milo's **bark** woke me up" lands near *dog sounds*, while "the tree's **bark** is rough" lands near *trees*: same word, different meaning.

| Question | Keyword search | Semantic retrieval |
| --- | --- | --- |
| "What does my dog have for breakfast?" | **Misses** "Milo eats chicken every morning": no words in common | **Finds it**: same meaning |
| "Milo's microchip number MC-4471" | **Finds it**: the exact number appears in the text | **May miss it**: a code like MC-4471 carries almost no meaning |

The second row is why production systems often use **both** at once (**hybrid search**, later in the guide).

# Reranking

Vector search is **fast but rough**: it compares the question's numbers with each chunk's numbers, made *separately*. It can rank a chunk that merely mentions the same words above the one that actually answers.

A **reranker** is a second model that reads the **question and one chunk together** and outputs one relevance score. It's much more accurate, but slower, so it runs only on the few candidates the vector search found:

<figure class="arch-figure" id="reranking-diagram" data-note="Retrieve wide, then rerank">
<div class="svg-embed" data-src="reranking.svg"></div>
<figcaption>Vector search put Food only 3rd: "About Milo" mentions Milo a lot, so it looked close. The reranker reads each chunk with the question and moves Food to the top. (Illustration; real scores come later in the guide.)</figcaption>
</figure>

| | Embedding model | Reranker |
| --- | --- | --- |
| Reads | One text at a time | Question **and** chunk together |
| Output | 384 numbers per text | One relevance score per pair |
| Speed | Very fast; chunk vectors are computed once at ingestion | Slower; runs on every question for every candidate |
| Used for | Finding ~10 candidates among thousands | Choosing the best 3 of those 10 |

This **retrieve wide, then rerank** pattern is standard in production RAG.

# Relevant Context and Grounding

The best 3 chunks after reranking are the **relevant context**. rag-api pastes them into the prompt, numbered, after a strict rule, the way a teacher says *"open-book exam: answer only from the book, and if it isn't in the book, say so."*

<figure class="arch-figure" id="grounding-diagram" data-note="Grounded: answer from the context, or say it isn't there">
<div class="svg-embed" data-src="grounding.svg"></div>
<figcaption>The same prompt shape for every question. Grounded means every claim comes from a chunk, and "I don't know" when none of them has the answer.</figcaption>
</figure>

| What can go wrong | Where to look |
| --- | --- |
| The answer is in the documents, but a wrong one comes back | **Retrieval**: was the right chunk among the 10 candidates? (check `/search` before `/ask`) |
| The right chunk was found but didn't make the best 3 | **Reranking**: look at its reranker score |
| Answer cut off or missing a detail | **Chunking**: the key sentence was split, or the chunk was too small |
| Unrelated chunks always end up in the prompt | **No score threshold**: the best 3 are sent even when all of them are poor matches |
| The model ignores the context or makes things up | **The prompt**, or a model too small to follow instructions well |

**RAG quality = data + chunking + embeddings + retrieval + reranking + prompt + LLM.** A better LLM can't fix bad retrieval, which is why the guide tests retrieval (`/search`) on its own before the full answer (`/ask`).

# Citations

A **citation** tells the reader where each part of the answer came from, so they can check it. The chunks in the prompt are numbered, the model writes those numbers next to its claims, and rag-api returns what each number points to:

<figure class="arch-figure" id="citations-diagram" data-note="Each [n] points to a chunk and its source">
<div class="svg-embed" data-src="citations.svg"></div>
<figcaption>The numbers come from the prompt (Relevant Context and Grounding); the source and section come from each chunk's metadata.</figcaption>
</figure>

What rag-api returns for the same answer:

```json
{
  "answer": "Milo eats chicken every morning and rice at night [1], and he won't eat broccoli [2].",
  "citations": [
    {"n": 1, "source": "milo.txt", "section": "Food",     "chunk": "milo#2", "snippet": "Milo eats chicken every morning and rice at night."},
    {"n": 2, "source": "milo.txt", "section": "Dislikes", "chunk": "milo#3", "snippet": "He won't touch broccoli, even with gravy."}
  ]
}
```

> **Note:** citations make answers **checkable**, not automatically correct. A small model can put the wrong number next to a claim, so the tests open each cited snippet and check it really says what the answer claims.

# The Whole Pipeline

Every concept on this page, in the order a document and a question pass through them:

<figure class="arch-figure" id="concepts-pipeline" data-note="All the concepts, in pipeline order">
<div class="svg-embed" data-src="concepts-pipeline.svg"></div>
<figcaption>Top row: done once to fill the vector index. Bottom row: done on every question. They meet at semantic retrieval, where the question's vector is compared with the stored ones.</figcaption>
</figure>

# Sharing a GPU: Time-Slicing, MPS and MIG

By default Kubernetes gives a whole GPU to one Pod. Our two A10Gs are already taken by Qwen, and RAG needs two more models (embedder and reranker), but Qwen uses only a fraction of the GPU's compute. There are three ways to share a GPU between Pods:

| | **Time-slicing** | **MPS** (Multi-Process Service) | **MIG** (Multi-Instance GPU) |
| --- | --- | --- | --- |
| How | Pods take turns on the whole GPU, switching rapidly | Pods' work runs on the GPU at the same time | The GPU is cut in hardware into up to 7 smaller GPUs |
| Memory isolation | **None**: each app must limit itself | Limits can be set, but it's not hardware isolation | **Full**: each slice has its own memory |
| Fault isolation | None: one crash can affect others | Limited | Full |
| Performance | Good when the GPU isn't saturated | Better than time-slicing for many small jobs | Predictable, guaranteed share |
| Kubernetes setup | Device-plugin config: "advertise each GPU as N" | Device-plugin config | GPU Operator / MIG manager, profiles like `1g.10gb` |
| GPUs | Any NVIDIA GPU, including **A10G** | Most data-centre GPUs | **A100, A30, H100, H200, B200 only** |
| On AWS | g4dn, g5, g6, p-instances | Same | **p4d, p4de, p5, p5e, p6** (smallest: p4d.24xlarge, 8 × A100, ~$22–33/hour) |

**This guide uses time-slicing**: the A10G doesn't support MIG. Each GPU is advertised as **3**; Qwen limits itself to 60% of memory, the embedder to 15% and the reranker to 15%, leaving ~10% free. Because time-slicing has no memory isolation, those limits are what keeps the models from crashing each other.

<div class="fig-frame"><iframe title="Interactive figure: one A10G time-sliced between three models" loading="lazy" data-dark="assets/gpu-time-slicing.html" data-light="assets/gpu-time-slicing-light.html" src="assets/gpu-time-slicing-light.html"></iframe><p class="fig-note">Interactive: hover over the figure (or use the arrow keys) to pick a model. The GPU chip (compute) takes the colour of the model running in that slice, one model at a time; the bar in front shows each model's fixed share of the 23,028 MiB of GPU memory, drawn to scale.</p></div>

> **Note:** MIG is the right choice when different teams or tenants share expensive GPUs and must not affect each other. It's covered here as a concept; trying it requires a p4d/p5 instance.

**Check yourself** (click a question to see the answer):

<div class="quiz">
<details><summary>Why are documents cut into chunks instead of embedded whole?</summary><p>So search can return the one paragraph that answers the question, and so a few results fit in the LLM's prompt. A whole document is about many things and matches weakly.</p></details>
<details><summary>What does the overlap between chunks protect against?</summary><p>Losing context at a chunk boundary. The last sentences of one chunk also start the next, so a rule or fact that spans the boundary is still whole in one chunk.</p></details>
<details><summary>"My dog loves meat" and "Milo eats chicken" share no words. Why are their embeddings close?</summary><p>Embeddings capture meaning, not spelling. Both sentences are about a dog eating meat, so the model gives them similar numbers.</p></details>
<details><summary>Why must the question use the same embedding model as the chunks?</summary><p>Each model makes its own "map" of meaning. Numbers from two different models can't be compared, like coordinates on two different maps.</p></details>
<details><summary>S3 Vectors returns distances 0.18 and 0.61. Which chunk is more relevant?</summary><p>0.18. Cosine distance is 0 for the same meaning, so smaller is closer.</p></details>
<details><summary>If a vector can't be turned back into words, how does the LLM get the chunk's text?</summary><p>From the metadata. Each vector is stored with its chunk text and source, and both come back with the search result.</p></details>
<details><summary>Why retrieve 10 chunks and then rerank to 3, instead of retrieving 3?</summary><p>Vector search is fast but rough. Taking 10 makes sure the right chunks are among the candidates; the reranker reads each one with the question and picks the best 3 precisely.</p></details>
<details><summary>What should a grounded RAG answer when the documents don't contain the answer?</summary><p>That the provided documents don't contain enough information, instead of guessing.</p></details>
<details><summary>Do citations prove the answer is correct?</summary><p>No. They make it checkable: you can open the cited chunk and see if it really says that.</p></details>
<details><summary>Why can't this guide use MIG to share the GPU?</summary><p>The A10G doesn't support MIG; it needs A100/H100-class GPUs. The guide uses time-slicing, with a memory limit per model.</p></details>
</div>

# 1. Share Each GPU Three Ways (Time-Slicing)

> **Why:** RAG needs two more models on the GPUs, the <span class="gloss">embedder</span> and the reranker, but each A10G is already given whole to one Qwen replica. Time-slicing makes Kubernetes see **3 GPUs per node**, and lowering Qwen's memory reservation frees the space the other two models need.

The vLLM Deployment is **patched**:

| File (in `eks-rag-pipeline/`) | What it changes |
| --- | --- |
| [`k8s/gpu-sharing/nvdp-time-slicing-values.yaml`](eks-rag-pipeline/k8s/gpu-sharing/nvdp-time-slicing-values.yaml) | NVIDIA device plugin: `timeSlicing` with `replicas: 3`, so each GPU is advertised as 3 |
| [`k8s/gpu-sharing/llm-shared-gpu-patch.yaml`](eks-rag-pipeline/k8s/gpu-sharing/llm-shared-gpu-patch.yaml) | Qwen: `--gpu-memory-utilization` 0.85 → **0.60**; requests 3 CPU / 10 GiB → **2 CPU / 6 GiB**; anti-affinity: **one Qwen per GPU node** |

| Setting | Why |
| --- | --- |
| `replicas: 3` | One slice each for Qwen, the embedder and the reranker |
| `renameByDefault: false` | Pods keep asking for `nvidia.com/gpu: 1`; nothing else has to change |
| `failRequestsGreaterThanOne: true` | A Pod asking for 2 slices gets an error instead of a misleading "2 GPUs" that are really the same GPU |
| `--gpu-memory-utilization=0.60` | Time-slicing shares compute but **not memory**: each model must cap its own share, or they crash each other |
| Anti-affinity on `app: llm` | With 3 slices per node, both Qwen replicas could land on one GPU (60% + 60% doesn't fit); this keeps them apart |
| Lower CPU / RAM requests | A g5.xlarge has 4 vCPUs and 16 GiB; Qwen reserved 3 vCPUs and 10 GiB, leaving no room for two more Pods |

## Before

```bash
kubectl get nodes -l workload=gpu -o custom-columns=NODE:.metadata.name,GPU:.status.allocatable.'nvidia\.com/gpu'
for p in $(kubectl -n ai get pods -l app=llm -o name); do
  echo "$p $(kubectl -n ai exec $p -- nvidia-smi --query-gpu=memory.used,memory.total --format=csv,noheader)"; done
```

```text
NODE                           GPU
ip-10-0-112-193.ec2.internal   1
ip-10-0-150-139.ec2.internal   1
pod/llm-7796487994-852mn 19510 MiB, 23028 MiB
pod/llm-7796487994-g4cdw 19510 MiB, 23028 MiB
```

One GPU per node, and Qwen holds **85%** of each GPU's memory.

<figure class="arch-figure" id="k8s-time-slicing-fig" data-note="How the files fit together">
<div class="svg-embed" data-src="k8s-time-slicing.svg"></div>
<figcaption>The values file becomes a ConfigMap; the device plugin reads <code>replicas: 3</code> and advertises each GPU as three slices; each model Pod asks for one.</figcaption>
</figure>

## Turn on time-slicing

```bash
cd eks-rag-pipeline
helm upgrade --install nvdp nvdp/nvidia-device-plugin --version 0.20.1 \
  -n nvidia-device-plugin -f k8s/gpu-sharing/nvdp-time-slicing-values.yaml --wait
kubectl -n nvidia-device-plugin get pods -o wide
kubectl get nodes -l workload=gpu -o custom-columns=NODE:.metadata.name,GPU:.status.allocatable.'nvidia\.com/gpu'
```

```text
Release "nvdp" has been upgraded. Happy Helming!
STATUS: deployed
REVISION: 2
NAME                              READY   STATUS    NODE
nvdp-nvidia-device-plugin-fxkfs   2/2     Running   ip-10-0-150-139.ec2.internal
nvdp-nvidia-device-plugin-kc45c   2/2     Running   ip-10-0-112-193.ec2.internal
NODE                           GPU
ip-10-0-112-193.ec2.internal   3
ip-10-0-150-139.ec2.internal   3
```

Each A10G now counts as **3**. The plugin Pods are `2/2`: a config-manager sidecar now reads the time-slicing config from the ConfigMap `nvdp-nvidia-device-plugin-configs`. Nothing changed on the GPU itself; only what Kubernetes is told.

## Make room on the GPU for Qwen's neighbours

```bash
kubectl -n ai patch deployment llm --type strategic --patch-file k8s/gpu-sharing/llm-shared-gpu-patch.yaml
kubectl -n ai rollout status deploy/llm --timeout=10m
kubectl -n ai get pods -l app=llm -o wide
```

```text
deployment.apps/llm patched
deployment "llm" successfully rolled out          ← 83 s, image already on the nodes
NAME                   READY   STATUS    NODE
llm-5cd9c786dc-nld86   1/1     Running   ip-10-0-150-139.ec2.internal
llm-5cd9c786dc-wpndz   1/1     Running   ip-10-0-112-193.ec2.internal
```

Still one Qwen per node. GPU memory and what vLLM can still hold:

```bash
for p in $(kubectl -n ai get pods -l app=llm -o name); do
  echo "$p $(kubectl -n ai exec $p -- nvidia-smi --query-gpu=memory.used,memory.total --format=csv,noheader)"; done
kubectl -n ai logs deploy/llm | grep -E "GPU KV cache size"
kubectl describe nodes -l workload=gpu | grep -E "^Name:|nvidia.com/gpu +[0-9]|^  cpu |^  memory "
```

```text
pod/llm-5cd9c786dc-nld86 13800 MiB, 23028 MiB
pod/llm-5cd9c786dc-wpndz 13800 MiB, 23028 MiB
GPU KV cache size: 1,013,840 tokens, Maximum concurrency for 4,096 tokens per request: 247.52x
Name:               ip-10-0-112-193.ec2.internal
  cpu                2250m (57%)   0 (0%)
  memory             6272Mi (42%)  10752Mi (72%)
  nvidia.com/gpu     1             1
Name:               ip-10-0-150-139.ec2.internal
  cpu                2250m (57%)   0 (0%)
  memory             6272Mi (42%)  10752Mi (72%)
  nvidia.com/gpu     1             1
```

| | Before | After |
| --- | --- | --- |
| GPUs Kubernetes sees per node | 1 | **3** (1 used by Qwen, 2 free) |
| Qwen's GPU memory | 19,510 MiB (85%) | **13,800 MiB (60%)**: ~9 GB free per GPU |
| Qwen can still hold | — | **247** full 4,096-token requests at once: plenty for this guide |
| CPU / memory reserved on each GPU node | 3 vCPU / 10 GiB | **2.25 vCPU / 6.1 GiB** |

The existing chat app still works:

```bash
kubectl -n ai run p1-test --rm -i --restart=Never --image=curlimages/curl:8.11.1 \
  --overrides='{"spec":{"nodeSelector":{"workload":"system"}}}' -- \
  curl -s -X POST http://chat-api.ai.svc.cluster.local/v1/ask -H "Content-Type: application/json" \
  -d '{"question":"In one sentence, what is a GPU?","max_tokens":40}'
```

```text
{"answer":"A GPU (Graphics Processing Unit) is an integrated circuit designed to accelerate the rendering of images and video on computers by processing data from multiple sources concurrently.","model":"qwen2.5-0.5b-instruct","finish_reason":"stop","completion_tokens":31,"latency_ms":116,"tokens_per_s":266.8}
```

> **Note:** to undo this step, re-apply `eks-gpu-llm-inference/k8s/gpu/01-llm-vllm.yaml` and run the same `helm upgrade` without the `-f` values file.

# 2. Run the Embedding Model on the GPU

> **Why:** every chunk, and later every question, has to become 384 numbers. The **embedder** does that: `BAAI/bge-small-en-v1.5` served by vLLM in each GPU's second slice. It's the same vLLM image as Qwen, already on the nodes, so it starts in under a minute.

[`k8s/models/01-embedder.yaml`](eks-rag-pipeline/k8s/models/01-embedder.yaml) in a new `rag` namespace ([`k8s/00-namespace.yaml`](eks-rag-pipeline/k8s/00-namespace.yaml)):

| Setting | Why |
| --- | --- |
| `BAAI/bge-small-en-v1.5`, served as `bge-small` | Small (33M parameters), English, 384 numbers per text |
| `--runner=pooling` | An embedding model: it returns one vector per text instead of generating words |
| `--max-model-len=512` | The model's limit: chunks must stay under 512 tokens |
| `--gpu-memory-utilization=0.15` | Its cap on the shared GPU (Qwen has 60%) |
| `nvidia.com/gpu: 1` | One of the 3 time-sliced slices |
| Anti-affinity, `replicas: 2` | One embedder per GPU node |
| `maxSurge: 0` | Updates replace a Pod instead of starting an extra one, so it never needs a 4th slice |
| `VLLM_API_KEY` from Secret `rag-models-key` | Only callers with the key (rag-indexer, rag-api) can use it |
| ClusterIP Service `embedder:8000` | Reachable only inside the cluster |

```bash
cd eks-rag-pipeline
kubectl apply -f k8s/00-namespace.yaml
kubectl -n rag create secret generic rag-models-key --from-literal=key="$(openssl rand -hex 32)"
kubectl apply -f k8s/models/01-embedder.yaml
kubectl -n rag rollout status deploy/embedder --timeout=10m
kubectl -n rag get pods -o wide
```

```text
namespace/rag created
secret/rag-models-key created
deployment.apps/embedder created
service/embedder created
deployment "embedder" successfully rolled out          ← 52 s
NAME                        READY   STATUS    NODE
embedder-65c99dbbd9-2dx8q   1/1     Running   ip-10-0-150-139.ec2.internal
embedder-65c99dbbd9-fnbdl   1/1     Running   ip-10-0-112-193.ec2.internal
```

From the vLLM log:

```text
Resolved architecture: BertModel
Found pooling configuration.
Model loading took 0.06 GiB memory and 5.821991 seconds
```

The whole model is **0.06 GiB**, against ~1 GiB for Qwen. Each GPU now runs two models:

```bash
kubectl describe nodes -l workload=gpu | grep -E "^Name:|nvidia.com/gpu +[0-9]"
kubectl -n ai exec <llm-pod-on-ip-10-0-112-193> -- nvidia-smi --query-gpu=memory.used,memory.total --format=csv,noheader
```

```text
Name:               ip-10-0-112-193.ec2.internal
  nvidia.com/gpu     2             2
Name:               ip-10-0-150-139.ec2.internal
  nvidia.com/gpu     2             2
14349 MiB, 23028 MiB
```

**2 of 3 slices** used on each node (Qwen + embedder). GPU memory went from 13,800 to **14,349 MiB**: the embedder actually uses ~550 MiB of its 15% allowance.

## See real embeddings

Embed the Milo sentences from the Concepts page, plus the question, from a test Pod that has the key:

```bash
kubectl -n rag exec emb-test -- sh -c 'curl -s -o /dev/null -w "no key: HTTP %{http_code}\n" \
  -X POST http://embedder.rag.svc.cluster.local:8000/v1/embeddings -H "Content-Type: application/json" -d @/tmp/req.json'
kubectl -n rag exec emb-test -- sh -c 'curl -s -X POST http://embedder.rag.svc.cluster.local:8000/v1/embeddings \
  -H "Authorization: Bearer $KEY" -H "Content-Type: application/json" -d @/tmp/req.json' > emb.json
```

`req.json`:

```json
{"model": "bge-small", "input": ["Milo eats chicken every morning", "My dog loves meat for breakfast",
  "Milo goes for a walk in the park", "The GPU runs the LLM", "What does Milo eat?"]}
```

```text
no key: HTTP 401
model: bge-small | vectors: 5 | numbers each: 384 | prompt_tokens: 41 | time: 0.021 s
first 6 numbers of "Milo eats chicken every morning": [0.0121, -0.0573, 0.0159, -0.0052, -0.0158, -0.0193]
vector length: 1.0
```

5 texts → **5 vectors of 384 numbers**, in **21 ms** on the GPU. Each vector has length 1.0 (normalized), so cosine similarity is just the dot product. Compared with the question (computed with a few lines of Python on `emb.json`):

| Sentence | Cosine similarity to "What does Milo eat?" | Cosine distance |
| --- | --- | --- |
| "Milo eats chicken every morning" | **0.811** | **0.189** |
| "Milo goes for a walk in the park" | 0.671 | 0.329 |
| "My dog loves meat for breakfast" | 0.647 | 0.353 |
| "The GPU runs the LLM" | 0.405 | 0.595 |

| Pair | Similarity |
| --- | --- |
| "Milo eats chicken" vs "My dog loves meat" (same meaning, no shared words) | **0.730** |
| "Milo eats chicken" vs "The GPU runs the LLM" (unrelated) | 0.497 |

What the real numbers show:

* **The idea works:** the food sentence is clearly closest to the question, and the GPU sentence is clearly farthest. "My dog loves meat" is close to "Milo eats chicken" with no shared words.
* **Real scores are squeezed:** even the unrelated sentence scores 0.40–0.50, not 0. With this model, "related" vs "unrelated" is roughly **0.7+ vs ~0.5**, which matters when choosing a score threshold later.
* **Embeddings are rough:** "Milo goes for a walk" (wrong topic) beat "My dog loves meat" (right topic) because it shares the word *Milo*. This is exactly the problem the **reranker** in Step 3 fixes.

# 3. Run the Reranker on the GPU

> **Why:** Step 2 showed embeddings are rough: "Milo goes for a walk" beat "My dog loves meat" for *"What does Milo eat?"* just because it shares the word *Milo*. The **reranker** reads the question and each chunk **together** and scores how well the chunk answers it. It runs in each GPU's third slice.

[`k8s/models/02-reranker.yaml`](eks-rag-pipeline/k8s/models/02-reranker.yaml) is the embedder's manifest with a different model:

| Setting | Why |
| --- | --- |
| `BAAI/bge-reranker-base`, served as `bge-reranker` | A cross-encoder (278M parameters): question + chunk in, one relevance score out |
| `--runner=pooling` | Scores text pairs through `/v1/rerank`; doesn't generate text |
| `--max-model-len=512` | Question **and** chunk together must fit in 512 tokens |
| `--gpu-memory-utilization=0.15` | GPU total: Qwen 60% + embedder 15% + reranker 15% = **90%** |
| Same key, anti-affinity, `maxSurge: 0`, ClusterIP `reranker:8000` | As for the embedder |

```bash
kubectl apply -f k8s/models/02-reranker.yaml
kubectl -n rag rollout status deploy/reranker --timeout=10m
kubectl -n rag get pods -o wide
```

```text
deployment.apps/reranker created
service/reranker created
deployment "reranker" successfully rolled out          ← 82 s
NAME                        READY   STATUS    NODE
embedder-65c99dbbd9-2dx8q   1/1     Running   ip-10-0-150-139.ec2.internal
embedder-65c99dbbd9-fnbdl   1/1     Running   ip-10-0-112-193.ec2.internal
reranker-d754d854d-nwl8c    1/1     Running   ip-10-0-112-193.ec2.internal
reranker-d754d854d-wml5k    1/1     Running   ip-10-0-150-139.ec2.internal
```

From the vLLM log:

```text
Resolved architecture: XLMRobertaForSequenceClassification
Model loading took 0.53 GiB memory and 14.653597 seconds
```

The GPUs are now full, as planned:

```bash
kubectl describe nodes -l workload=gpu | grep -E "^Name:|nvidia.com/gpu +[0-9]|^  cpu |^  memory "
kubectl -n ai exec <llm-pod-on-ip-10-0-112-193> -- nvidia-smi --query-gpu=memory.used,memory.total --format=csv,noheader
```

```text
Name:               ip-10-0-112-193.ec2.internal
  cpu                3250m (82%)    0 (0%)
  memory             10368Mi (70%)  18944Mi (128%)
  nvidia.com/gpu     3              3
Name:               ip-10-0-150-139.ec2.internal
  cpu                3250m (82%)    0 (0%)
  memory             10368Mi (70%)  18944Mi (128%)
  nvidia.com/gpu     3              3
15736 MiB, 23028 MiB
```

| On each GPU node | Value |
| --- | --- |
| GPU slices | **3 of 3** used: Qwen, embedder, reranker |
| GPU memory | **15,736 MiB of 23,028** (68%): Qwen 13,800 + embedder ~550 + reranker ~1,390 |
| CPU requested | 3.25 of ~3.9 vCPU (82%) |
| Memory requested / limits | 10.1 GiB (70%) / 18.5 GiB (**128%**) |

> **Note:** memory **limits** add up to more than the node has (128%). That's allowed: limits are ceilings, and the Pods use far less. It only matters if all three grow at once, and then the kernel would stop the biggest one. Requests (70%) are what the scheduler guarantees.

<figure class="arch-figure" id="k8s-models-fig" data-note="How the model files fit together">
<div class="svg-embed" data-src="k8s-models.svg"></div>
<figcaption>Each model file makes a Deployment (one Pod per GPU node) and a Service that finds those Pods by label. One Secret holds the key every caller uses.</figcaption>
</figure>

## Does it fix the order?

The same question and sentences as in Step 2, to `/v1/rerank`:

```json
{"model": "bge-reranker", "query": "What does Milo eat?",
 "documents": ["Milo eats chicken every morning", "Milo goes for a walk in the park",
               "My dog loves meat for breakfast", "The GPU runs the LLM"]}
```

```bash
kubectl -n rag exec rr-test -- sh -c 'curl -s -X POST http://reranker.rag.svc.cluster.local:8000/v1/rerank \
  -H "Authorization: Bearer $KEY" -H "Content-Type: application/json" -d @/tmp/req.json'
```

```text
no key: HTTP 401
model: bge-reranker | prompt_tokens: 64 | time: 0.051 s
  0.6532  index 0  Milo eats chicken every morning
  0.0234  index 2  My dog loves meat for breakfast
  0.0000  index 1  Milo goes for a walk in the park
  0.0000  index 3  The GPU runs the LLM
```

| Sentence | Embedder (Step 2): similarity, rank | Reranker: score, rank |
| --- | --- | --- |
| "Milo eats chicken every morning" | 0.811 · 1st | **0.653 · 1st** |
| "My dog loves meat for breakfast" | 0.647 · **3rd** | 0.023 · **2nd** ↑ |
| "Milo goes for a walk in the park" | 0.671 · **2nd** | 0.000 · **3rd** ↓ |
| "The GPU runs the LLM" | 0.405 · 4th | 0.000 · 4th |

* **The order is fixed:** "My dog loves meat" (about food) moved above "walk in the park" (shares only the name).
* **The scores spread out:** the embedder gave everything 0.4–0.8; the reranker gives **0.65** to the real answer and **~0** to the rest. That makes a threshold easy: drop chunks scoring, say, under 0.01 instead of always sending 3.
* **It reads meaning, not spelling:** "Milo" in the walk sentence no longer helps it.
* **Cost:** 4 pairs in **51 ms**. That's why it runs on 10 candidates, not on every chunk in the index.

# 4. Create the Document and Vector Storage (CloudFormation)

> **Why:** the pipeline needs two stores outside the cluster: an **S3 bucket** for the source documents (what ingestion reads) and an **S3 Vectors index** for the chunk vectors (what retrieval searches). Pods reach them with **EKS Pod Identity**: each Kubernetes service account gets its own IAM role, with only the permissions it needs, and no keys in any Pod.

<figure class="arch-figure" id="k8s-storage-fig" data-note="What the stack creates">
<div class="svg-embed" data-src="k8s-storage.svg"></div>
<figcaption>One template, one stack: storage, events, image repositories, and the IAM roles that Pod Identity hands to the two ServiceAccounts.</figcaption>
</figure>

[`cfn/rag-storage.yaml`](eks-rag-pipeline/cfn/rag-storage.yaml), stack `ai-inference-gpu-rag-storage`:

| Resource | Settings | Why |
| --- | --- | --- |
| S3 bucket `rag-documents-<account>-<region>` | Encrypted (SSE-S3), public access blocked, no ACLs, versioning on, HTTPS only | Source documents; S3 bucket names are global, so the account and Region make it unique |
| S3 Vectors bucket `rag-vectors` | — | The vector database |
| S3 Vectors index `docs` | `float32`, **dimension 384**, **cosine**, `text` non-filterable | Must match the embedder (384 numbers); cosine for meaning; the chunk text is returned but never filtered on |
| IAM role for `rag/rag-indexer` | `s3:ListBucket`, `s3:GetObject` on the documents bucket; `PutVectors`, `DeleteVectors`, `ListVectors`, `GetVectors`, `GetIndex` on the index | Reads documents, writes (and replaces) vectors |
| IAM role for `rag/rag-api` | `QueryVectors`, `GetVectors` on the index **only** | Searches; `GetVectors` is required to get the chunk text back with the results |
| 2 Pod Identity associations | namespace `rag`, service accounts `rag-indexer` and `rag-api` | EKS gives each Pod its role's temporary credentials |
| Tags | `auto-delete=never` on every resource and on the stack | Excluded from the account's cost clean-up |

| Who | Read documents | Write vectors | Search vectors |
| --- | --- | --- | --- |
| rag-indexer | ✅ | ✅ | — |
| rag-api | — | — | ✅ |

The API that answers questions **can't change the knowledge base**, and the indexer can't be used to search it.

```bash
cd eks-rag-pipeline
cfn-lint cfn/rag-storage.yaml
aws cloudformation create-stack --stack-name ai-inference-gpu-rag-storage --region us-east-1 \
  --template-body file://cfn/rag-storage.yaml --capabilities CAPABILITY_IAM \
  --tags Key=auto-delete,Value=never Key=project,Value=eks-rag-pipeline
aws cloudformation wait stack-create-complete --stack-name ai-inference-gpu-rag-storage --region us-east-1
aws cloudformation describe-stacks --stack-name ai-inference-gpu-rag-storage --region us-east-1 \
  --query "Stacks[0].[StackStatus, Outputs]"
```

```text
CREATE_COMPLETE                                  ← about 50 s
DocumentsBucketName   rag-documents-<account>-us-east-1
VectorBucketName      rag-vectors
IndexArn              arn:aws:s3vectors:us-east-1:<account>:bucket/rag-vectors/index/docs
IndexerRoleArn        arn:aws:iam::<account>:role/ai-inference-gpu-rag-storage-IndexerRole-…
ApiRoleArn            arn:aws:iam::<account>:role/ai-inference-gpu-rag-storage-ApiRole-…
```

Check what was created:

```bash
aws s3vectors get-index --vector-bucket-name rag-vectors --index-name docs --region us-east-1
aws eks list-pod-identity-associations --cluster-name ai-inference-gpu --namespace rag --region us-east-1
aws s3api get-public-access-block --bucket rag-documents-<account>-us-east-1
```

```text
indexName: docs   dataType: float32   dimension: 384   distanceMetric: cosine
metadataConfiguration: {nonFilterableMetadataKeys: [text]}
pod identity:  rag/rag-api   rag/rag-indexer
public access block: BlockPublicAcls true · IgnorePublicAcls true · BlockPublicPolicy true · RestrictPublicBuckets true
tags (bucket and index): auto-delete=never, project=eks-rag-pipeline
```

> **Note:** the index **dimension can't be changed** later (`Update requires: Replacement`). Switching to an embedding model with a different size means creating a new index and re-embedding every chunk.

# 5. Write and Upload the Documents

> **Why:** RAG answers only from what's in the documents, so test documents should have facts the model can't know (Milo's food, the café's hours) and leave some questions **unanswerable** (Milo's favourite toy), so grounding can be tested. Headings (`## Food`) give every chunk a **section** label.

Plain-text files in [`docs/`](eks-rag-pipeline/docs/):

| File | Sections | Good test questions |
| --- | --- | --- |
| `milo.txt` | About Milo · Food · Dislikes · Walks · Health | "What does Milo eat?" · "Who is Milo's vet?" |
| `pawsome-cafe.txt` | Opening hours · Menu for people · Menu for dogs · House rules · Events | "Is the café open on Monday?" · "What can my dog eat there?" |
| `riverside-dog-park.txt` | Opening hours · Areas · Rules · Facilities | "Can Milo swim at the park?" · "Are drones allowed?" |
| `elm-street-vet.txt` | Opening hours · Vets · Prices · Visiting tips | "How much is teeth cleaning?" (added in Step 6 to test automatic indexing) |

Each file starts with a `# Title`, and each section with a `## Heading`:

```text
# All about Milo

## Food
Milo eats chicken every morning and rice at night. At breakfast he gets 200 grams of boiled
chicken with a spoon of pumpkin. ...
```

## Count the tokens

Chunk sizes are measured in **the embedder's own tokens**, so ask the embedder (vLLM's `/tokenize`) for each section:

```bash
curl -s -X POST http://embedder.rag.svc.cluster.local:8000/tokenize \
  -H "Authorization: Bearer $KEY" -H "Content-Type: application/json" \
  -d '{"model": "bge-small", "prompt": "<section text>"}'           # → {"count": 87, ...}
```

```text
milo.txt                 About Milo         82 tokens
milo.txt                 Food               87 tokens
milo.txt                 Dislikes           58 tokens
milo.txt                 Walks              67 tokens
milo.txt                 Health             59 tokens
pawsome-cafe.txt         Opening hours      65 tokens
pawsome-cafe.txt         Menu for people    58 tokens
pawsome-cafe.txt         Menu for dogs      64 tokens
pawsome-cafe.txt         House rules        56 tokens
pawsome-cafe.txt         Events             53 tokens
riverside-dog-park.txt   Opening hours      61 tokens
riverside-dog-park.txt   Areas              80 tokens
riverside-dog-park.txt   Rules             265 tokens
riverside-dog-park.txt   Facilities         47 tokens
milo.txt                 TOTAL             353 tokens
pawsome-cafe.txt         TOTAL             296 tokens
riverside-dog-park.txt   TOTAL             453 tokens
```

**Choosing the chunk rule from these numbers:** every file is under 500 tokens, so a plain 500-token rule would turn each **whole file into one chunk**, and "What does Milo eat?" would retrieve all of `milo.txt`. So the indexer uses **one chunk per section, at most 200 tokens, cut at sentence ends, with about 30 tokens of overlap**:

| | Result |
| --- | --- |
| 13 sections ≤ 200 tokens | One chunk each, kept whole |
| `riverside-dog-park.txt` · Rules (265 tokens) | Split into **2 chunks** of whole sentences; the last 2 sentences of part 1 also start part 2 |
| **Total** | **15 chunks** → 15 vectors in S3 Vectors |

This is the split drawn in the Chunking concept.

## Upload to S3

```bash
aws s3 cp docs/ s3://rag-documents-<account>-us-east-1/ --recursive --content-type "text/plain; charset=utf-8"
aws s3 ls s3://rag-documents-<account>-us-east-1/
```

```text
2026-11-13 16:06:35       1578 milo.txt
2026-11-13 16:06:36       1345 pawsome-cafe.txt
2026-11-13 16:06:36       2117 riverside-dog-park.txt
```

The documents are ingested from here, not from the repo: in a real system people add files to the bucket and the indexer picks them up.

# 6. Automatic Indexing: S3 Events → rag-indexer

> **Why:** nobody should have to "run the indexer" by hand. When a file lands in the bucket it should be searchable a moment later, and when it's deleted, Milo's assistant should stop quoting it. S3 can announce every change as an **event**; a **queue** keeps the events safe until the indexer has handled them.

<figure class="arch-figure" id="ingest-events" data-note="From upload to searchable vector">
<div class="svg-embed" data-src="ingest-events.svg"></div>
<figcaption>Upload or delete → event → queue → indexer → vectors. The queue is why nothing is lost while the Pod restarts.</figcaption>
</figure>

| Piece | What it does | Why this one |
| --- | --- | --- |
| S3 → **EventBridge** | The bucket sends `Object Created` / `Object Deleted` events | One switch on the bucket (`EventBridgeEnabled`), no code |
| EventBridge **rule** `rag-documents-changed` | Lets through only events from the documents bucket | Other buckets and event types are ignored |
| **SQS** queue `rag-ingest` | Holds each event until the indexer deletes it ("done") | If the Pod is down or busy, events wait instead of being lost |
| **Dead-letter queue** `rag-ingest-dlq` | Receives an event that failed 3 times | A broken file can't block the queue; you inspect it later |
| **rag-indexer** Deployment (1 Pod) | Reads the file, chunks, enriches, embeds, writes vectors | Runs on a system node; the GPU work is done by the embedder |

New files in the RAG repo:

| File | Contents |
| --- | --- |
| [`indexer/indexer.py`](eks-rag-pipeline/indexer/indexer.py) | The indexer (Python, boto3 only, ~200 lines) |
| [`indexer/Dockerfile`](eks-rag-pipeline/indexer/Dockerfile) | `python:3.12-slim`, non-root user, no open port |
| [`k8s/indexer/rag-indexer.yaml`](eks-rag-pipeline/k8s/indexer/rag-indexer.yaml) | ServiceAccount `rag-indexer` + Deployment |
| [`cfn/rag-storage.yaml`](eks-rag-pipeline/cfn/rag-storage.yaml) | Updated: events, queues, ECR repository, SQS permission for the indexer role |

## What the indexer does with one file

1. **Read** the file from S3 and split it at `## ` headings: one section = one chunk.
2. **Measure** each section with the embedder's `/tokenize`. If it's over **200 tokens**, pack **whole sentences** up to 200 and start the next chunk with the last sentences (up to **30 tokens**) of the previous one.
3. **Enrich** each chunk: `source`, `title`, `section`, `chunk`, `etag` and the original `text`.
4. **Embed** `"title - section: text"` in one call to the embedder, so every vector also carries the chunk's context ("All about Milo - Food: Milo eats chicken…").
5. **Write** with `PutVectors` under the key `milo.txt#2`, then delete any old keys of that file that no longer exist (a document that shrank from 5 to 4 sections).

> **Note:** chunks are cut at **sentence ends**, not at an exact token position. The model is uncased (it lower-cases everything), so text rebuilt from tokens would lose "Milo" and "Dr. Rivera". Cutting whole sentences keeps the original words and never splits a rule in half.

Two safety habits make it **idempotent** (running it twice gives the same result):

* For each event it checks the bucket **now** (`HeadObject`), whatever the event said: an old "created" event for a file deleted since then just removes its vectors.
* At start-up it **reconciles**: it compares every file's `etag` in S3 with the `etag` stored in the vectors, indexes what's new or changed, and removes vectors of files that are gone. This also covers events missed before the queue existed.

## Deploy the AWS side

```bash
aws cloudformation deploy --stack-name ai-inference-gpu-rag-storage --region us-east-1 \
  --template-file cfn/rag-storage.yaml --capabilities CAPABILITY_IAM \
  --tags auto-delete=never project=eks-rag-pipeline
```

The change set, checked before running it: only additions and in-place changes.

```text
Add     DocumentEventsRule      AWS::Events::Rule
Add     IngestQueue             AWS::SQS::Queue
Add     IngestDeadLetterQueue   AWS::SQS::Queue
Add     IngestQueuePolicy       AWS::SQS::QueuePolicy      # only this rule may send
Add     IndexerRepository       AWS::ECR::Repository       # immutable tags, scan on push
Modify  DocumentsBucket         AWS::S3::Bucket            Replacement: False   # EventBridgeEnabled
Modify  IndexerRole             AWS::IAM::Role             Replacement: False   # + sqs:ReceiveMessage/DeleteMessage
Modify  DocumentsBucketPolicy, IndexerPodIdentity          Replacement: False
UPDATE_COMPLETE
```

<figure class="arch-figure" id="k8s-indexer-fig" data-note="How the indexer's file fits together">
<div class="svg-embed" data-src="k8s-indexer.svg"></div>
<figcaption>Numbers follow one upload: event, long poll, read the file, embed, store.</figcaption>
</figure>

## Build, push and deploy the indexer

```bash
export REG=<account>.dkr.ecr.us-east-1.amazonaws.com
aws ecr get-login-password --region us-east-1 | docker login --username AWS --password-stdin $REG
docker buildx build --platform linux/amd64 -t $REG/rag-indexer:v1 --push indexer/

export INDEXER_IMAGE=$REG/rag-indexer:v1 AWS_REGION=us-east-1 \
       DOCS_BUCKET=rag-documents-<account>-us-east-1 \
       QUEUE_URL=https://sqs.us-east-1.amazonaws.com/<account>/rag-ingest
envsubst < k8s/indexer/rag-indexer.yaml | kubectl apply -f -
kubectl -n rag logs deploy/rag-indexer -f
```

At start-up, the index is empty, so reconcile indexes all three files:

```text
16:55:37 reconcile: 3 files in s3://rag-documents-<account>-us-east-1, 0 sources in index
16:55:38   milo.txt#1   About Milo        80 tokens
16:55:38   milo.txt#2   Food              85 tokens
...
16:55:39   riverside-dog-park.txt#3   Rules            191 tokens
16:55:39   riverside-dog-park.txt#4   Rules             95 tokens
16:55:39   riverside-dog-park.txt#5   Facilities        45 tokens
16:55:39 index  riverside-dog-park.txt: 5 chunks, 384 dims, 0 stale removed, 0.7s
16:55:39 waiting for S3 events on rag-ingest
```

**15 chunks** from 3 files in about 1.5 seconds. Rules became 191 + 95 tokens; the 23 tokens they share are its 2 boundary sentences.

> **Note:** these counts are 2 lower than in Step 5. `/tokenize` adds the model's start and end markers (`[CLS]`, `[SEP]`) by default; the indexer counts only the text.

## Test it: upload a new file

Add [`docs/elm-street-vet.txt`](eks-rag-pipeline/docs/elm-street-vet.txt), the clinic where Milo sees Dr. Rivera:

```bash
aws s3 cp docs/elm-street-vet.txt s3://rag-documents-<account>-us-east-1/ --content-type "text/plain; charset=utf-8"
```

```text
16:56:33 event  Object Created: elm-street-vet.txt
16:56:34   elm-street-vet.txt#1   Opening hours     52 tokens
16:56:34   elm-street-vet.txt#2   Vets              50 tokens
16:56:34   elm-street-vet.txt#3   Prices            39 tokens
16:56:34   elm-street-vet.txt#4   Visiting tips     48 tokens
16:56:34 index  elm-street-vet.txt: 4 chunks, 384 dims, 0 stale removed, 0.2s
```

Uploaded at 16:56:32, searchable at 16:56:34: **about 2 seconds**, with no command run.

## Test it: delete a file

```text
16:57:14 event  Object Deleted: test-delete-me.txt
16:57:15 delete test-delete-me.txt: 1 vectors removed
```

## Test it: restart the Pod

```bash
kubectl -n rag rollout restart deploy/rag-indexer
```

```text
17:00:16 reconcile: 4 files in s3://rag-documents-<account>-us-east-1, 4 sources in index
17:00:16 ok     elm-street-vet.txt: unchanged, 4 chunks
17:00:16 ok     milo.txt: unchanged, 5 chunks
17:00:16 ok     pawsome-cafe.txt: unchanged, 5 chunks
17:00:16 ok     riverside-dog-park.txt: unchanged, 5 chunks
```

Nothing is re-embedded: the `etag`s match.

## Check the index

```bash
aws s3vectors list-vectors --vector-bucket-name rag-vectors --index-name docs --return-metadata --region us-east-1
aws sqs get-queue-attributes --queue-url .../rag-ingest-dlq --attribute-names ApproximateNumberOfMessages
```

```text
19 vectors: elm-street-vet.txt#1-4 · milo.txt#1-5 · pawsome-cafe.txt#1-5 · riverside-dog-park.txt#1-5

milo.txt#2:
  source: milo.txt   title: All about Milo   section: Food   chunk: 2
  etag:   6f2766fe074d2c67636e5d274a983581
  text:   "Milo eats chicken every morning and rice at night. At breakfast he gets 200 grams ..."

dead-letter queue: 0 messages
```

> **Note:** the Pod has **no Service and no open port**: it only makes outbound calls. It runs as a non-root user with a read-only filesystem, and its liveness probe checks that the poll loop touched `/tmp/heartbeat` in the last 2 minutes.

# 7. The RAG API: Search, Rerank, Answer with Citations

> **Why:** everything so far fills the library. **rag-api** is the librarian: it takes a question, finds the best passages, and asks Qwen to answer **only from them**, with the passage numbers as citations. It runs on a CPU node; the three GPU models do the heavy work.

<figure class="arch-figure" id="ask-flow" data-note="One real /v1/ask request">
<div class="svg-embed" data-src="ask-flow.svg"></div>
<figcaption>Real timings from the cluster. Almost all the time is the LLM writing; retrieval takes about 0.1 s.</figcaption>
</figure>

| Endpoint | What it returns |
| --- | --- |
| `POST /v1/search` | The 10 nearest chunks, reordered by the reranker, with both scores. No LLM. Good for debugging retrieval |
| `POST /v1/ask` | `answer`, `quote` (the sentence it's based on), `citations` (only the passages the answer cites), `grounded`, timings |
| `GET /readyz` | Ready only if the embedder, the reranker and Qwen all answer |

New files in the RAG repo:

| File | Contents |
| --- | --- |
| [`rag-api/main.py`](eks-rag-pipeline/rag-api/main.py) | FastAPI app: embed → `QueryVectors` → rerank → prompt → Qwen |
| [`k8s/rag-api/rag-api.yaml`](eks-rag-pipeline/k8s/rag-api/rag-api.yaml) | ServiceAccount `rag-api`, Deployment (2 replicas), ClusterIP Service, PodDisruptionBudget |
| [`k8s/llm/llm-qwen-3b-patch.yaml`](eks-rag-pipeline/k8s/llm/llm-qwen-3b-patch.yaml) | Shared LLM upgrade: Qwen2.5-0.5B → **Qwen2.5-3B** (same 60% GPU slice) |
| [`k8s/llm/chat-api-model-patch.yaml`](eks-rag-pipeline/k8s/llm/chat-api-model-patch.yaml) | The EKS guide's chat-api follows the new model name |
| [`cfn/rag-storage.yaml`](eks-rag-pipeline/cfn/rag-storage.yaml) | Updated: ECR repository `rag-api` |

## Deploy

<figure class="arch-figure" id="k8s-rag-api-fig" data-note="How the rag-api file fits together">
<div class="svg-embed" data-src="k8s-rag-api.svg"></div>
<figcaption>Every question takes the same four calls, in order: embed, search, rerank, answer.</figcaption>
</figure>

```bash
# the shared LLM runs Qwen2.5-3B (same 60% GPU slice); chat-api follows the new model name
kubectl -n ai patch deployment llm --type strategic --patch-file k8s/llm/llm-qwen-3b-patch.yaml
kubectl -n ai patch deployment chat-api --type strategic --patch-file k8s/llm/chat-api-model-patch.yaml

# rag-api reaches Qwen with the LLM's API key: copy it into the rag namespace (Secrets are per namespace)
kubectl -n rag create secret generic rag-llm-key \
  --from-literal=key="$(kubectl -n ai get secret llm-api-key -o jsonpath='{.data.key}' | base64 -d)"

docker buildx build --platform linux/amd64 -t $REG/rag-api:v4 --push rag-api/
RAG_API_IMAGE=$REG/rag-api:v4 AWS_REGION=us-east-1 \
  envsubst '${RAG_API_IMAGE} ${AWS_REGION}' < k8s/rag-api/rag-api.yaml | kubectl apply -f -

# test from your laptop, loopback only
kubectl -n rag port-forward --address 127.0.0.1 svc/rag-api 18080:80
curl -s localhost:18080/readyz
```

```text
{"ready":true,"embedder":true,"reranker":true,"llm":true}
```

> **Note:** rag-api is **internal only** (ClusterIP Service, no LoadBalancer, no route on the public gateway yet). The port-forward binds `127.0.0.1`, so only your laptop can reach it. Exposing it with authentication is a later step.

## Results

```bash
curl -s -X POST localhost:18080/v1/ask -H 'Content-Type: application/json' -d '{"question":"Who is Milo'\''s vet?"}'
```

```text
{"answer": "Dr. Rivera is Milo's vet [1].",
 "quote":  "\"Milo sees Dr. Rivera at the Elm Street Vet Clinic once a year in March.\" [1]",
 "citations": [{"n": 1, "source": "milo.txt", "title": "All about Milo", "section": "Health",
                "key": "milo.txt#5", "rerank_score": 0.799}],
 "grounded": true,
 "timings": {"embed_ms": 10, "search_ms": 66, "rerank_ms": 22, "llm_ms": 562, "total_ms": 660}}
```

| Question | Answer | Cited |
| --- | --- | --- |
| What does Milo eat? | Chicken for breakfast, rice with vegetables for dinner, and cheese after his evening walk [1] | `milo.txt` Food |
| Who is Milo's vet? | Dr. Rivera is Milo's vet [1] | `milo.txt` Health |
| Are drones allowed in the park? | Drones are not allowed because they scare the dogs [1] | `riverside-dog-park.txt` Rules |
| Can I bring my 10 kg dog to the Big Dog Field? | No, it is only for dogs over 15 kilograms [1] | `riverside-dog-park.txt` Areas |
| How much does teeth cleaning cost? | 180 dollars [1] | `elm-street-vet.txt` Prices |
| When is the Puppy Social? | First Sunday of every month, 9 to 11 in the morning [1] | `pawsome-cafe.txt` Events |
| Is the Pawsome Cafe open on Monday? | "Yes, the Pawsome Cafe is closed on Mondays [1]" ⚠ | `pawsome-cafe.txt` Opening hours; the quote is right, the "Yes" is wrong |
| What is Milo's favourite toy? | I don't know: the documents don't say | none (not in the documents) |
| Can Milo swim at the dog park? | I don't know: the documents don't say | none (see below) |
| Who won the 2022 football World Cup? | I don't know (no LLM call, 95 ms) | none (nothing scored above 0.05) |

**9 of 10 are right**, and every answer either cites its source or says "I don't know". None was made up.

What the two imperfect ones teach:

* **Monday:** a 3B model still sometimes starts a no-answer with "Yes". The **quote** shows the truth, which is why showing the evidence matters.
* **Swim:** the answer needs **two facts from two documents**: Milo goes to Riverside Dog Park (`milo.txt` Walks) and dogs may swim at the River Beach (`riverside-dog-park.txt` Areas). The reranker scores each one alone as weakly related. This is a **multi-hop** question; fixes like query rewriting or more context come in the production-improvements step.

# 8. Production Improvements: Query Rewriting, Hybrid Search, Caching

> **Why:** the Step 7 pipeline does one search per question. That fails when the answer needs **two facts** ("Milo's vet" → which clinic → its Saturday hours), it can miss **exact words** that vector search blurs ("MC-4471"), and it repeats all the GPU work for a question it answered a minute ago. Three changes in rag-api fix these; the models and the index stay the same.

<figure class="arch-figure" id="improvements" data-note="What changes in rag-api">
<div class="svg-embed" data-src="improvements.svg"></div>
<figcaption>Green boxes are new. The question "What time does Milo's vet close on Saturday?" needs two hops: find the vet, then the vet's hours.</figcaption>
</figure>

Baseline before the changes (Step 7 version):

| Question | Answer | Why |
| --- | --- | --- |
| Can Milo swim at the dog park? | I don't know | Needs `milo.txt` Walks **and** the park's Areas |
| What time does Milo's vet close on Saturday? | I don't know | Needs `milo.txt` Health **and** the clinic's Opening hours |

## 1. Query rewriting (multi-hop)

Before searching, Qwen splits the question into **one search per fact**. A few-shot example ("What time does Tom's dentist open on Friday?" → "Who is Tom's dentist?" + "What are the dentist's opening hours on Friday?") shows the pattern. Then:

* The **original question is always searched first**: a rewrite can drop a detail ("Milo"), never the question itself.
* The searches run **in order**, and each one carries the **best sentence found by the previous one**. That's how the second search learns the clinic's name:

```text
q1  What time does Milo's vet close on Saturday?
q2  Who is Milo's vet? Milo sees Dr. Rivera at the Elm Street Vet Clinic once a year in March.
q3  When does Milo's vet close on Saturday? Milo sees Dr. Rivera at the Elm Street Vet Clinic once a year in March.
```

* The best 2 passages of **each** search go to Qwen (up to 4 in total), so every hop is in the prompt.

> **Note:** "best sentence" means the one sharing the most words with the question, not simply the first. For the swim question, the first sentence of Walks is about walk times; the useful one is "On weekends the family takes him to the Riverside Dog Park". Sentence splitting also skips abbreviations, so "Dr. Rivera" stays whole.

## 2. Hybrid search (meaning + exact words)

Vector search matches **meaning**; it's weak on **exact, rare tokens** like codes, names and unusual words. **BM25** is the classic keyword score: it rewards chunks containing the question's words, especially rare ones. rag-api now runs both and merges them with **Reciprocal Rank Fusion** (RRF): each chunk scores `1 / (60 + rank)` in every list it appears in, and the scores are added. A chunk found by both lists rises to the top.

```text
Question      Chunk                       vector rank   keyword rank   after reranking
MC-4471       milo.txt#1  About Milo           9             1          0.926
xylitol       pawsome-cafe.txt#3  Dogs menu    5             1          0.041 (still first)
Dr. Chen      elm-street-vet.txt#2  Vets       1             1          0.994
```

With 19 chunks, vector search still finds "MC-4471" at rank 9. With 19,000 chunks, rank 9 would turn into rank 900 and the chunk would never reach the reranker. Keyword search finds it at rank 1 either way.

BM25 needs the text of every chunk, so rag-api loads all chunks from S3 Vectors (`ListVectors`) at start-up and again **every 60 seconds**. It rebuilds the keyword index only when the **corpus version** (a hash of every key and `etag`) changes, that is, when the indexer has added, changed or deleted a document. The rag-api IAM role gained `s3vectors:ListVectors` (read-only) for this.

> **Note:** an in-memory BM25 suits a small corpus (thousands of chunks). For millions, use a search engine with both kinds of search built in, such as Amazon OpenSearch Service.

## 3. Caching

| Cache | Key → value | Lifetime | Saves |
| --- | --- | --- | --- |
| **Answer** | question (lower-case, single spaces) → full reply | 10 min, and **cleared when the corpus version changes** | Everything: rewrite, searches, reranking, Qwen |
| **Embedding** | query text → 384 numbers | 24 h (same model, same numbers) | Embedder calls |
| **Rewrite** | question → search queries | 24 h | One Qwen call |

```text
Q: Can Milo swim at the dog park?    cache: miss   1,342 ms
Q: Can Milo swim at the dog park?    cache: hit        0 ms
```

`GET /v1/stats` shows the corpus version and the hit/miss counts per cache. The answer cache is cleared on a document change because an old answer may now be wrong: a cache must never outlive the facts it was built from.

> **Note:** each Pod has its own cache (2 replicas = 2 caches, so the first repeat may still miss). For a shared cache, use Amazon ElastiCache. vLLM also caches on its own: **prefix caching** (on by default) reuses the work for the identical system prompt and examples at the start of every request.

## Deploy

```bash
aws cloudformation deploy --stack-name ai-inference-gpu-rag-storage --region us-east-1 \
  --template-file cfn/rag-storage.yaml --capabilities CAPABILITY_IAM \
  --tags auto-delete=never project=eks-rag-pipeline        # + s3vectors:ListVectors for rag-api

docker buildx build --platform linux/amd64 -t $REG/rag-api:v9 --push rag-api/
kubectl -n rag set image deploy/rag-api api=$REG/rag-api:v9
curl -s localhost:18080/v1/stats
```

```text
corpus: {version: 77afdc43fc02, bm25: true, chunks: 19, loaded_at: 19:43:50}
```

New settings (environment variables, all optional): `HYBRID`, `REWRITE`, `MAX_SUBQUERIES` (3), `PER_SUBQUERY` (2), `MAX_PASSAGES` (4), `CACHE_TTL_S` (600), `CORPUS_REFRESH_S` (60).

## Results

| Question | Answer | Cited |
| --- | --- | --- |
| Can Milo swim at the dog park? | Milo can swim at the dog park when the green flag is up [2] | `riverside-dog-park.txt` Areas |
| What time does Milo's vet close on Saturday? | The vet closes at 1 o'clock on Saturday [2] | `elm-street-vet.txt` Opening hours |
| How much does Milo's vet charge for a check-up? | 55 dollars for a normal check-up [1] | `elm-street-vet.txt` Prices |
| Which dog has microchip MC-4471? | Milo has microchip MC-4471 [1] | `milo.txt` About Milo |
| Who is Dr. Chen? | The clinic's dental specialist, who cleans teeth on Tuesdays and Thursdays [1] | `elm-street-vet.txt` Vets |
| Is the Pawsome Cafe open on Monday? | The Pawsome Cafe is closed on Mondays [1] | `pawsome-cafe.txt` Opening hours |
| Is parking free at the dog park? | "No, parking is not free" ⚠ | `riverside-dog-park.txt` Opening hours (the gate fee) |
| What is Milo's favourite toy? | I don't know | none |

Both multi-hop questions are now answered, and so are the follow-ups ("Milo's vet's check-up price"). The Monday answer is also fixed by the clearer answer instruction ("state the facts from the quotes directly").

**The parking answer is wrong, and it teaches the next lesson:** the Facilities chunk says "The **car park** has 40 spaces and is free", but the question says "**parking**". BM25 needs the same word, and the reranker scored the chunk 0.001, so Qwen used the nearest fee it was given (visitors pay 5 dollars at the gate). Synonyms are a known gap. Fixes include having the rewrite add synonyms ("parking, car park"), or writing documents with the words people actually use.

The cost: a first-time answer now takes **1–2 s instead of 0.3–1 s** (one extra Qwen call for the rewrite, plus 1–3 searches). A repeated question takes **0 ms**.

# Key Takeaways

> **RAG in one sentence:** instead of hoping the LLM *knows* the answer, the system **looks it up** in your own documents at question time and hands the LLM the right passages, so the answer is current, specific and checkable.

<figure class="arch-figure" id="takeaway-pipeline" data-note="The whole pipeline built in this guide">
<div class="svg-embed" data-src="concepts-pipeline.svg"></div>
<figcaption>Indexing (top) runs when documents change; answering (bottom) runs for every question.</figcaption>
</figure>

## An answer is only as good as its weakest stage

A RAG answer passes through three stages, and each one can ruin it on its own:

| Stage | What can go wrong | Seen in this guide |
| --- | --- | --- |
| **Retrieval**: find the right chunks | The answer isn't among the passages | "Who is Milo's vet?" missed the Health chunk until the reranker saw the title and section |
| **Context**: what goes into the prompt | Right chunk, but missing the second fact, or buried in noise | Swim and vet-on-Saturday needed two documents → query rewriting |
| **Generation**: the LLM writes | Right passage, wrong reading | Qwen 0.5B read "closed on Mondays" and answered "open" → 3B and quote-then-answer |

**A better LLM can't rescue bad retrieval**: if the passage isn't in the prompt, the model can only guess or say "I don't know". So when an answer is wrong, check `/v1/search` first: was the right chunk there?

## What each piece is for

| Piece | Job | Here |
| --- | --- | --- |
| Documents + **chunking** | Cut knowledge into searchable pieces | One chunk per section, ≤ 200 tokens |
| **Enrichment** | Labels for citing, filtering and context | `source`, `title`, `section`, `chunk`, `etag` |
| **Embeddings** | Turn meaning into numbers | `bge-small-en-v1.5`, 384 numbers, GPU slice |
| **Vector index** | Find chunks by meaning, fast | Amazon S3 Vectors, cosine |
| **Keyword search** | Find exact words and codes | BM25, fused with vectors (RRF) |
| **Reranker** | Read question + chunk together, keep the best | `bge-reranker-base`, GPU slice |
| **LLM** | Write the answer from the passages only | Qwen2.5-3B on vLLM, GPU slice |
| **Grounding + citations** | Every fact traceable; "I don't know" when unsupported | Quote, `[1]`, threshold 0.05 |
| **Ingestion pipeline** | Keep the index in sync with the documents | S3 events → SQS → rag-indexer, ~2 s |
| **API** | One service that runs it all | rag-api, CPU nodes, ClusterIP |

## From prototype to production

A first RAG demo is "embed, search, prompt". What makes it production-grade is everything around that loop, and most of it is **infrastructure**, not the model:

| | Status in this guide |
| --- | --- |
| Automatic ingestion, deletes, idempotent re-indexing | ✓ Step 6 |
| Metadata and citations | ✓ Steps 6–7 |
| Reranking, grounding threshold | ✓ Step 7 |
| Multi-hop query rewriting, hybrid search, caching | ✓ Step 8 |
| Least-privilege IAM per workload, private by default | ✓ Steps 4, 7 (Pod Identity, ClusterIP) |
| GPU sharing for three models | ✓ Step 1 (time-slicing) |
| Evaluation with a fixed question set | Next |
| Authentication and exposure through the gateway | Next |
| Observability: latency per stage, "I don't know" rate, queue depth | Next |
| Shared cache, larger search engine at scale | Production options (ElastiCache, OpenSearch) |

**The habit that mattered most:** change one thing, then re-run the same questions. Every improvement in this guide came from a real answer that was wrong.

# Glossary

Every term the guide uses, in plain language. On every page, the first use of a term is underlined with dots: hover or focus it for the same definition.

<div id="glossary"></div>
