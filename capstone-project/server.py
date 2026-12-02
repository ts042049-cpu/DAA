"""
Local web server for Mini-Courier Planner frontend.
Uses Python standard library only (no third-party packages required)
and invokes the algorithms directly from main.py.
"""

import csv
import json
import random
import time
from http import HTTPStatus
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse

import main

BASE_DIR = Path(__file__).resolve().parent
FRONTEND_DIR = BASE_DIR / "frontend"
RUNTIME_CSV = BASE_DIR / "results" / "runtime_results.csv"


def sanitize_parcels(raw_parcels):
    """Validate and normalize parcel dictionaries from client requests."""
    cleaned = []
    valid_nodes = set(main.build_graph().keys()) - {"Depot"}
    for idx, item in enumerate(raw_parcels, start=1):
        pid = str(item.get("id", f"P{idx:02d}")).strip() or f"P{idx:02d}"
        dest = str(item.get("destination", "A")).strip().upper()
        if dest not in valid_nodes:
            raise ValueError(f"Invalid destination '{dest}' for parcel {pid}. Must be one of {sorted(valid_nodes)}.")
        weight = int(item.get("weight", 1))
        value = int(item.get("value", 0))
        priority = int(item.get("priority", 1))
        deadline = int(item.get("deadline", 1))
        if weight < 1:
            raise ValueError(f"Weight for parcel {pid} must be >= 1.")
        if value < 0 or priority < 1 or deadline < 1:
            raise ValueError(f"Value (>=0), priority (>=1), and deadline (>=1) must be valid integers for {pid}.")
        cleaned.append({
            "id": pid,
            "destination": dest,
            "weight": weight,
            "value": value,
            "priority": priority,
            "deadline": deadline,
        })
    return cleaned


def sanitize_graph(raw_graph):
    """Validate custom undirected graph edge weights if supplied."""
    default_graph = main.build_graph()
    if not raw_graph:
        return default_graph

    graph = {node: {} for node in default_graph}
    for u, neighbors in raw_graph.items():
        if u not in graph or not isinstance(neighbors, dict):
            continue
        for v, w in neighbors.items():
            if v in graph and u != v:
                weight = int(w)
                if weight <= 0:
                    raise ValueError(f"Edge weight ({u}-{v}) must be positive.")
                graph[u][v] = weight
                graph[v][u] = weight

    # Ensure every node has at least default connectivity if empty
    for node in graph:
        if not graph[node]:
            return default_graph
    return graph


def compute_dp_trace(sorted_parcels, capacity, dp):
    """Identify which (i, w) cells belong to the backtracked knapsack solution."""
    n = len(sorted_parcels)
    chosen_indices = []
    trace_cells = []
    remaining = capacity
    for i in range(n, 0, -1):
        trace_cells.append([i, remaining])
        if dp[i][remaining] != dp[i - 1][remaining]:
            chosen_indices.append(i - 1)
            remaining -= sorted_parcels[i - 1]["weight"]
    trace_cells.append([0, remaining])
    chosen_indices.reverse()
    return chosen_indices, trace_cells


def run_plan_pipeline(parcels, capacity, graph):
    """Execute all 4 Mini-Courier Planner phases from main.py."""
    sorted_parcels = main.merge_sort(parcels)
    selected, total_value, dp = main.knapsack(sorted_parcels, capacity)
    chosen_indices, trace_cells = compute_dp_trace(sorted_parcels, capacity, dp)

    distances, paths = main.all_pairs_shortest_paths(graph)
    destinations = sorted({p["destination"] for p in selected})

    shortest_paths = []
    for dest in destinations:
        shortest_paths.append({
            "destination": dest,
            "distance": distances["Depot"][dest],
            "path": paths["Depot"][dest],
        })

    if destinations:
        tour_route, tour_distance = main.nearest_neighbor_tsp(
            destinations, distances, start="Depot"
        )
        tour_legs = []
        for idx in range(len(tour_route) - 1):
            src = tour_route[idx]
            dst = tour_route[idx + 1]
            tour_legs.append({
                "from": src,
                "to": dst,
                "distance": distances[src][dst],
                "road_path": paths[src][dst],
            })
    else:
        tour_route = []
        tour_distance = 0
        tour_legs = []

    selected_ids = {p["id"] for p in selected}
    return {
        "input_count": len(parcels),
        "capacity": capacity,
        "graph": graph,
        "sorted_parcels": sorted_parcels,
        "knapsack": {
            "selected": selected,
            "rejected": [p for p in sorted_parcels if p["id"] not in selected_ids],
            "total_weight": sum(p["weight"] for p in selected),
            "total_value": total_value,
            "dp_table": dp,
            "chosen_row_indices": chosen_indices,
            "trace_cells": trace_cells,
        },
        "dijkstra": {
            "destinations": destinations,
            "shortest_paths": shortest_paths,
            "all_distances": distances,
            "all_paths": paths,
        },
        "tsp": {
            "route": tour_route,
            "total_distance": tour_distance,
            "legs": tour_legs,
        },
    }


def load_runtime_results():
    """Read results/runtime_results.csv if present."""
    if not RUNTIME_CSV.exists():
        return []
    rows = []
    with open(RUNTIME_CSV, newline="", encoding="utf-8") as f:
        for row in csv.DictReader(f):
            rows.append({
                "input_size": int(row["input_size"]),
                "merge_sort_seconds": float(row["merge_sort_seconds"]),
                "knapsack_seconds": float(row["knapsack_seconds"]),
                "dijkstra_seconds": float(row["dijkstra_seconds"]),
            })
    return rows


def run_live_benchmark(sizes=None, knapsack_capacity=50, repeats=5):
    """Run runtime benchmark matching performance_test.py."""
    if sizes is None:
        sizes = [10, 25, 50, 100, 200]
    nodes = ["A", "B", "C", "D", "E"]
    graph = main.build_graph()
    rng = random.Random(42)

    def measure(fn):
        samples = []
        for _ in range(repeats):
            start = time.perf_counter()
            fn()
            samples.append(time.perf_counter() - start)
        return sum(samples) / len(samples)

    results = []
    for n in sizes:
        parcels = [{
            "id": f"P{i}",
            "destination": rng.choice(nodes),
            "weight": rng.randint(1, 10),
            "value": rng.randint(10, 100),
            "priority": rng.randint(1, 5),
            "deadline": rng.randint(1, 10),
        } for i in range(n)]
        results.append({
            "input_size": n,
            "merge_sort_seconds": measure(lambda: main.merge_sort(parcels)),
            "knapsack_seconds": measure(lambda: main.knapsack(parcels, knapsack_capacity)),
            "dijkstra_seconds": measure(lambda: main.dijkstra(graph, "Depot")),
        })
    return results


class CourierHandler(SimpleHTTPRequestHandler):
    """Serve frontend static assets and JSON API endpoints."""

    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(FRONTEND_DIR), **kwargs)

    def log_message(self, format, *args):
        # Keep console output concise
        print(f"[{self.address_string()}] {format % args}")

    def _send_json(self, payload, status=HTTPStatus.OK):
        body = json.dumps(payload).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def _read_json_body(self):
        length = int(self.headers.get("Content-Length", 0))
        if length <= 0:
            return {}
        raw = self.rfile.read(length)
        return json.loads(raw.decode("utf-8"))

    def do_GET(self):
        parsed = urlparse(self.path)
        if parsed.path == "/api/initial":
            try:
                parcels = main.load_parcels()
                graph = main.build_graph()
                capacity = 12
                plan = run_plan_pipeline(parcels, capacity, graph)
                self._send_json({
                    "parcels": parcels,
                    "capacity": capacity,
                    "graph": graph,
                    "plan": plan,
                    "runtime_results": load_runtime_results(),
                })
            except Exception as exc:
                self._send_json({"error": str(exc)}, status=HTTPStatus.INTERNAL_SERVER_ERROR)
            return

        if parsed.path == "/api/benchmark":
            try:
                results = run_live_benchmark()
                self._send_json({"runtime_results": results})
            except Exception as exc:
                self._send_json({"error": str(exc)}, status=HTTPStatus.INTERNAL_SERVER_ERROR)
            return

        if parsed.path == "/":
            self.path = "/index.html"
        return super().do_GET()

    def do_POST(self):
        parsed = urlparse(self.path)
        if parsed.path == "/api/plan":
            try:
                data = self._read_json_body()
                parcels = sanitize_parcels(data.get("parcels", []))
                capacity = int(data.get("capacity", 12))
                if capacity < 0 or capacity > 200:
                    raise ValueError("Capacity must be between 0 and 200.")
                graph = sanitize_graph(data.get("graph"))
                plan = run_plan_pipeline(parcels, capacity, graph)
                self._send_json({"plan": plan})
            except ValueError as exc:
                self._send_json({"error": str(exc)}, status=HTTPStatus.BAD_REQUEST)
            except Exception as exc:
                self._send_json({"error": str(exc)}, status=HTTPStatus.INTERNAL_SERVER_ERROR)
            return

        if parsed.path == "/api/benchmark":
            try:
                data = self._read_json_body()
                capacity = int(data.get("capacity", 50))
                if capacity < 1 or capacity > 200:
                    raise ValueError("Benchmark capacity must be between 1 and 200.")
                results = run_live_benchmark(knapsack_capacity=capacity)
                self._send_json({"runtime_results": results})
            except ValueError as exc:
                self._send_json({"error": str(exc)}, status=HTTPStatus.BAD_REQUEST)
            except Exception as exc:
                self._send_json({"error": str(exc)}, status=HTTPStatus.INTERNAL_SERVER_ERROR)
            return

        self._send_json({"error": "Endpoint not found"}, status=HTTPStatus.NOT_FOUND)


def start_server(host="127.0.0.1", port=8000):
    server = ThreadingHTTPServer((host, port), CourierHandler)
    print(f"Mini-Courier Planner UI running at http://{host}:{port}")
    print("Press Ctrl+C to stop.")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nShutting down server.")
        server.server_close()


if __name__ == "__main__":
    start_server()
