"""Cost per 1,000 concurrent agent sessions per hour, for each way of running agents.

    python3 cost_model.py --node-price <USD/hour> --sessions-per-node A=<n> B=<n> C=<n> [--nodes-overhead 2]

node-price         on-demand $/hour of the worker node type (look it up for your Region; not hard-coded here)
sessions-per-node  measured capacity of one node in each mode, at the turn-latency SLO (from results/)
nodes-overhead     fixed nodes every mode needs (system / control-plane add-ons), shared across the fleet
"""
import argparse
import math


def cost_per_1k(node_price, sessions_per_node, sessions=1000, overhead_nodes=0):
    nodes = math.ceil(sessions / sessions_per_node) + overhead_nodes
    return nodes, nodes * node_price


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--node-price", type=float, required=True)
    ap.add_argument("--sessions-per-node", nargs="+", required=True, help="MODE=N pairs, e.g. A=40 C=400")
    ap.add_argument("--sessions", type=int, default=1000)
    ap.add_argument("--nodes-overhead", type=int, default=0)
    a = ap.parse_args()
    rows = []
    for pair in a.sessions_per_node:
        mode, n = pair.split("=")
        nodes, cost = cost_per_1k(a.node_price, float(n), a.sessions, a.nodes_overhead)
        rows.append((mode, float(n), nodes, cost))
    base = rows[0][3]
    print(f"{'mode':<6}{'sessions/node':>14}{'nodes':>8}{'$/hour':>10}{'vs ' + rows[0][0]:>10}")
    for mode, n, nodes, cost in rows:
        print(f"{mode:<6}{n:>14.0f}{nodes:>8}{cost:>10.2f}{cost / base:>9.0%}")


if __name__ == "__main__":
    main()
