# loadgen

Locust (the tool Substrate's own suite uses), running inside the cluster. One user = one agent session.
The same session script talks to each mode through a small adapter (A: Service per session, B: create Pod,
C: Substrate router). Records per turn: wake-up latency, turn latency, state check, errors.
