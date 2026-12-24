# The three modes

All three run the same `agent-sim` image with the same requests and limits, on the same node type,
so the only difference is how sessions are mapped onto Pods.

| Folder | Mode | Kubernetes objects |
| --- | --- | --- |
| `a-pod-per-session/` | A. one always-on Pod per session | Deployment per session group (or StatefulSet) |
| `b-pod-per-turn/` | B. a new Pod per turn | Pod/Job created by the load generator each turn |
| `../kubernetes/workers`, `../kubernetes/actors` | C. Agent Substrate | `WorkerPool`, `ActorTemplate`, actors created with `kubectl ate` / the API |
