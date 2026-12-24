# KB: Gateway design and llm-d (parked for later)

Notes from a design discussion on 9 Nov 2026. Not part of the published guide (`eks-guide/`); kept here to revisit.
Context: the build in `inference-lb/` (see `inference-lb/GUIDE.md`).

Current request path:

```text
Client → NLB (L4) → Envoy public-gw (L7) → chat-api → Envoy llm-gw (least-request) → vLLM ×2 (A10G)
```

---

## 1. Why NLB → Envoy public-gw, not NLB → chat-api directly?

An NLB is **Layer 4**: it forwards TCP connections and never reads HTTP. Every edge job here is **per request**, so it needs a Layer 7 proxy. Without public-gw, chat-api would have to do this work itself or go without.

| Edge job | NLB alone | Envoy public-gw |
| --- | --- | --- |
| Expose only `/v1/ask` and `/healthz` | Can't see paths, so the whole port is open | Everything else returns 404 |
| Rate limit (20 req/s per replica) | No | Returns 429 before the app does any work |
| Timeouts and safe retries | No | 120 s timeout, bounded retries |
| Spread the load | Per connection: a keep-alive client stays on one chat-api Pod | Per request, across all Pods |
| Health checks | TCP: "the port is open" | HTTP, plus ejecting Pods that keep failing |

Why the gateway instead of the app:

- **Turning away excess traffic is cheapest at the edge.** A 429 from Envoy costs almost nothing; if chat-api rejects the request, it has already spent a connection, a worker and validation work on it.
- **Policy is separate from code.** Routes, limits and timeouts are Kubernetes objects (`HTTPRoute`, `BackendTrafficPolicy`). You change them with `kubectl apply`, not by rebuilding the image. This is the Gateway API split: the platform team owns gateways, app teams own routes.
- **Ready for what's next.** Canary releases (weighted `backendRefs`), JWT auth and HTTPS are small changes at the gateway instead of app code.

`llm-gw` is needed either way. It solves a different problem: requests to the GPUs vary a lot in cost, so it uses least-request balancing, outlier ejection and a circuit breaker.

**Cost:** one extra hop (about a millisecond on a request that takes about a second of GPU time) and two more Envoy Pods plus the Envoy Gateway controller.

**When NLB → chat-api directly is fine:** a private or internal API with trusted callers, no need for path filtering, rate limits or canaries. Alternative: an ALB instead of NLB + public-gw (AWS-managed Layer 7 with WAF, Cognito and ACM).

> Already in the guide: a one-paragraph version of this, under the Architecture diagram on the Overview page.

---

## 2. What is llm-d? Does it route to different models?

**Not mainly.** llm-d is a Kubernetes-native stack for distributed inference, built on **vLLM** and the **Gateway API Inference Extension** (`InferencePool`). Its main job is spreading traffic across replicas of the **same** model more intelligently than generic load balancing.

Its scheduler picks a replica per request using signals from the model servers:

- **Prefix/KV-cache awareness.** It sends a request to the replica that already has that prompt prefix cached, so prefill isn't repeated. This is the biggest gain.
- **Load awareness.** Queue depth and KV-cache use, not just in-flight count.
- **Prefill/decode split** (optional). Prompt processing and token generation run on separate GPU pools.

**Routing to different models** is done at the gateway layer by the Inference Extension: it reads the `model` field of an OpenAI-style request and picks the matching `InferencePool` (e.g. Llama in one pool, Qwen in another). It can do the same for LoRA adapters on a shared base model. llm-d can serve several models this way, with one pool per model, but that isn't its core purpose.

**Compared with this build:** llm-gw uses least-request balancing, which only counts in-flight requests. llm-d replaces that with cache- and queue-aware scheduling.

---

## 3. Where would llm-d fit in this architecture?

It replaces **hop 5**: Envoy `llm-gw` and its least-request policy. Everything in front stays the same.

```text
Today:      Client → NLB → public-gw → chat-api → Envoy llm-gw (least-request) → vLLM ×2
With llm-d: Client → NLB → public-gw → chat-api → Gateway + llm-d scheduler      → InferencePool (vLLM ×2)
```

| Part | Change |
| --- | --- |
| NLB, public-gw, chat-api | No change. chat-api points at the new gateway's Service (or keep the `llm-gw` name). |
| Envoy `llm-gw` | A Gateway that supports the Inference Extension. Its `HTTPRoute` targets an `InferencePool` instead of the `llm` Service. |
| Least-request policy | Replaced by llm-d's inference scheduler: picks a Pod per request by prefix cache, queue depth, KV-cache use. |
| Outlier ejection / circuit breaker | Mostly covered by the scheduler, which skips saturated or unhealthy Pods. Keep route timeouts. |
| vLLM Deployment | Same Pods and GPUs, labelled as `InferencePool` members. llm-d usually deploys vLLM through its own Helm charts, so in practice `k8s/gpu/01-llm-vllm.yaml` would be swapped for theirs. |

**When it's worth it:** small gain in this build (2 replicas, 0.5B model, short prompts). It pays off with long or shared prompt prefixes (chat history, large system prompts, RAG), bigger models and more replicas.

---

## 4. Which "Gateway" is that?

A Kubernetes Gateway API `Gateway` object plus the proxy Pods that carry traffic, the same kind of thing as `llm-gw` today. The difference: the proxy must support the **Gateway API Inference Extension**.

- **Preferred:** keep the existing **Envoy Gateway** `llm-gw` and point its `HTTPRoute` at an `InferencePool`. Works only if your Envoy Gateway version supports `InferencePool` backends. **To verify:** which version added it (Envoy Gateway release notes).
- **Otherwise:** a gateway llm-d documents and tests, e.g. **kgateway**, **Istio** or **Agentgateway**. Only `llm-gw` changes; `public-gw` stays on Envoy Gateway.

How they work together: for each request, the Envoy proxy calls the llm-d scheduler (the "endpoint picker", EPP, via Envoy `ext_proc`). The scheduler returns which vLLM Pod to use, and Envoy forwards the request there. The gateway moves the bytes; llm-d makes the routing decision.

---

## Open items for later

- [ ] Confirm Envoy Gateway `InferencePool` support and the minimum version.
- [ ] Pick the llm-d install path (Helm charts) and how it replaces `01-llm-vllm.yaml`.
- [ ] Decide on a benchmark that would show the gain: long shared system prompt or multi-turn chat, measuring TTFT and prefix-cache hit rate (`vllm bench serve`).
- [ ] Decide whether this becomes a new guide step or a separate page.
