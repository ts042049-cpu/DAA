/* Mini-Courier Planner Frontend Controller */

const DEFAULT_PARCELS = [
  { id: "P01", destination: "A", weight: 4, value: 80, priority: 5, deadline: 2 },
  { id: "P02", destination: "B", weight: 3, value: 60, priority: 4, deadline: 1 },
  { id: "P03", destination: "C", weight: 5, value: 100, priority: 3, deadline: 3 },
  { id: "P04", destination: "D", weight: 6, value: 120, priority: 5, deadline: 1 },
  { id: "P05", destination: "E", weight: 2, value: 50, priority: 2, deadline: 4 },
  { id: "P06", destination: "A", weight: 3, value: 70, priority: 4, deadline: 2 },
  { id: "P07", destination: "C", weight: 4, value: 90, priority: 3, deadline: 5 },
  { id: "P08", destination: "E", weight: 5, value: 110, priority: 5, deadline: 3 },
];

const DEFAULT_GRAPH = {
  Depot: { A: 4, B: 2 },
  A: { Depot: 4, B: 1, C: 5, D: 10 },
  B: { Depot: 2, A: 1, C: 8, D: 7, E: 6 },
  C: { A: 5, B: 8, D: 2, E: 3 },
  D: { A: 10, B: 7, C: 2, E: 4 },
  E: { B: 6, C: 3, D: 4 },
};

const DEFAULT_RUNTIME_RESULTS = [
  { input_size: 10, merge_sort_seconds: 0.00001502, knapsack_seconds: 0.00008458, dijkstra_seconds: 0.00001172 },
  { input_size: 25, merge_sort_seconds: 0.00004152, knapsack_seconds: 0.00020744, dijkstra_seconds: 0.00000930 },
  { input_size: 50, merge_sort_seconds: 0.00009742, knapsack_seconds: 0.00039578, dijkstra_seconds: 0.00000718 },
  { input_size: 100, merge_sort_seconds: 0.00021402, knapsack_seconds: 0.00076080, dijkstra_seconds: 0.00000780 },
  { input_size: 200, merge_sort_seconds: 0.00048834, knapsack_seconds: 0.00152458, dijkstra_seconds: 0.00000818 },
];

const NODE_POSITIONS = {
  Depot: { x: 80, y: 185 },
  A: { x: 230, y: 80 },
  B: { x: 230, y: 290 },
  C: { x: 425, y: 80 },
  D: { x: 560, y: 185 },
  E: { x: 425, y: 290 },
};

const state = {
  backendOnline: false,
  parcels: structuredClone(DEFAULT_PARCELS),
  capacity: 12,
  graph: structuredClone(DEFAULT_GRAPH),
  plan: null,
  runtimeResults: structuredClone(DEFAULT_RUNTIME_RESULTS),
  mapMode: "tour", // 'tour' | 'dijkstra' | 'weights'
  inspectedNode: "A",
  selectedDpCell: null,
  tourStepIndex: 0, // index into flattened road edges of TSP tour
  tourPlaying: false,
  tourTimer: null,
};

// -------------------- Client-Side Fallback Algorithms (mirrors main.py) --------------------

function jsMergeSort(parcels) {
  if (parcels.length <= 1) return parcels.map((p) => ({ ...p }));
  const mid = Math.floor(parcels.length / 2);
  const left = jsMergeSort(parcels.slice(0, mid));
  const right = jsMergeSort(parcels.slice(mid));
  const result = [];
  let i = 0;
  let j = 0;

  while (i < left.length && j < right.length) {
    const takeLeft =
      left[i].priority > right[j].priority ||
      (left[i].priority === right[j].priority && left[i].deadline <= right[j].deadline);
    if (takeLeft) {
      result.push(left[i++]);
    } else {
      result.push(right[j++]);
    }
  }
  return result.concat(left.slice(i), right.slice(j));
}

function jsKnapsack(parcels, capacity) {
  const n = parcels.length;
  const dp = Array.from({ length: n + 1 }, () => Array(capacity + 1).fill(0));
  for (let i = 1; i <= n; i++) {
    const wt = parcels[i - 1].weight;
    const val = parcels[i - 1].value;
    for (let w = 0; w <= capacity; w++) {
      dp[i][w] = dp[i - 1][w];
      if (wt <= w) {
        const candidate = val + dp[i - 1][w - wt];
        if (candidate > dp[i][w]) dp[i][w] = candidate;
      }
    }
  }

  const selected = [];
  const chosenIndices = [];
  const traceCells = [];
  let remaining = capacity;
  for (let i = n; i > 0; i--) {
    traceCells.push([i, remaining]);
    if (dp[i][remaining] !== dp[i - 1][remaining]) {
      selected.push(parcels[i - 1]);
      chosenIndices.push(i - 1);
      remaining -= parcels[i - 1].weight;
    }
  }
  traceCells.push([0, remaining]);
  selected.reverse();
  chosenIndices.reverse();
  return { selected, totalValue: dp[n][capacity], dp, chosenIndices, traceCells };
}

function jsDijkstra(graph, start) {
  const distances = {};
  const previous = {};
  const visited = new Set();
  for (const node of Object.keys(graph)) {
    distances[node] = Infinity;
    previous[node] = null;
  }
  distances[start] = 0;

  const nodes = Object.keys(graph);
  while (visited.size < nodes.length) {
    let bestNode = null;
    let bestDist = Infinity;
    for (const n of nodes) {
      if (!visited.has(n) && distances[n] < bestDist) {
        bestDist = distances[n];
        bestNode = n;
      }
    }
    if (bestNode === null) break;
    visited.add(bestNode);
    for (const [neighbor, wt] of Object.entries(graph[bestNode])) {
      const alt = distances[bestNode] + wt;
      if (alt < distances[neighbor]) {
        distances[neighbor] = alt;
        previous[neighbor] = bestNode;
      }
    }
  }
  return { distances, previous };
}

function jsReconstructPath(previous, start, target) {
  const path = [];
  let cur = target;
  while (cur !== null) {
    path.push(cur);
    cur = previous[cur];
  }
  path.reverse();
  return path[0] === start ? path : [];
}

function jsRunPlanLocal(parcels, capacity, graph) {
  const sortedParcels = jsMergeSort(parcels);
  const ks = jsKnapsack(sortedParcels, capacity);
  const selectedIds = new Set(ks.selected.map((p) => p.id));

  const allDistances = {};
  const allPaths = {};
  for (const src of Object.keys(graph)) {
    const { distances, previous } = jsDijkstra(graph, src);
    allDistances[src] = distances;
    allPaths[src] = {};
    for (const dst of Object.keys(graph)) {
      allPaths[src][dst] = jsReconstructPath(previous, src, dst);
    }
  }

  const destinations = [...new Set(ks.selected.map((p) => p.destination))].sort();
  const shortestPaths = destinations.map((dest) => ({
    destination: dest,
    distance: allDistances.Depot[dest],
    path: allPaths.Depot[dest],
  }));

  let route = [];
  let totalDistance = 0;
  const legs = [];

  if (destinations.length > 0) {
    const remaining = new Set(destinations);
    let current = "Depot";
    route = ["Depot"];
    while (remaining.size > 0) {
      let nextNode = null;
      let minD = Infinity;
      for (const candidate of remaining) {
        if (allDistances[current][candidate] < minD) {
          minD = allDistances[current][candidate];
          nextNode = candidate;
        }
      }
      totalDistance += minD;
      route.push(nextNode);
      legs.push({
        from: current,
        to: nextNode,
        distance: minD,
        road_path: allPaths[current][nextNode],
      });
      remaining.delete(nextNode);
      current = nextNode;
    }
    if (current !== "Depot") {
      const back = allDistances[current].Depot;
      totalDistance += back;
      route.push("Depot");
      legs.push({
        from: current,
        to: "Depot",
        distance: back,
        road_path: allPaths[current].Depot,
      });
    }
  }

  return {
    input_count: parcels.length,
    capacity,
    graph,
    sorted_parcels: sortedParcels,
    knapsack: {
      selected: ks.selected,
      rejected: sortedParcels.filter((p) => !selectedIds.has(p.id)),
      total_weight: ks.selected.reduce((acc, p) => acc + p.weight, 0),
      total_value: ks.totalValue,
      dp_table: ks.dp,
      chosen_row_indices: ks.chosenIndices,
      trace_cells: ks.traceCells,
    },
    dijkstra: {
      destinations,
      shortest_paths: shortestPaths,
      all_distances: allDistances,
      all_paths: allPaths,
    },
    tsp: {
      route,
      total_distance: totalDistance,
      legs,
    },
  };
}

// -------------------- API & State Sync --------------------

function showError(msg) {
  const banner = document.getElementById("error-banner");
  document.getElementById("error-text").textContent = msg;
  banner.classList.remove("hidden");
}

function clearError() {
  document.getElementById("error-banner").classList.add("hidden");
}

function updateBackendBadge(online) {
  state.backendOnline = online;
  const badge = document.getElementById("backend-badge");
  if (online) {
    badge.textContent = "Python Backend Active";
    badge.className = "status-pill status-online";
  } else {
    badge.textContent = "Standalone JS Mode";
    badge.className = "status-pill status-offline";
  }
}

async function initApp() {
  try {
    if (window.location.protocol.startsWith("http")) {
      const res = await fetch("/api/initial");
      if (res.ok) {
        const data = await res.json();
        state.parcels = data.parcels;
        state.capacity = data.capacity;
        state.graph = data.graph;
        state.plan = data.plan;
        if (data.runtime_results?.length) {
          state.runtimeResults = data.runtime_results;
        }
        updateBackendBadge(true);
        syncCapacityInputs();
        renderAll();
        return;
      }
    }
  } catch (_) {
    // Fall back to local JS computation
  }

  updateBackendBadge(false);
  state.plan = jsRunPlanLocal(state.parcels, state.capacity, state.graph);
  syncCapacityInputs();
  renderAll();
}

async function recomputePlan() {
  clearError();
  stopTourAnimation();
  state.tourStepIndex = 0;

  if (state.backendOnline) {
    try {
      const res = await fetch("/api/plan", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          parcels: state.parcels,
          capacity: state.capacity,
          graph: state.graph,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        showError(data.error || "Failed to compute plan on Python server.");
        return;
      }
      state.plan = data.plan;
      renderAll();
      return;
    } catch (_) {
      updateBackendBadge(false);
    }
  }

  state.plan = jsRunPlanLocal(state.parcels, state.capacity, state.graph);
  renderAll();
}

function syncCapacityInputs() {
  document.getElementById("capacity-range").value = Math.min(40, state.capacity);
  document.getElementById("capacity-number").value = state.capacity;
}

// -------------------- Rendering --------------------

function renderAll() {
  if (!state.plan) return;
  renderKpis();
  renderParcelManifest();
  renderRoadGraph();
  renderMapFooterControls();
  renderOverviewTab();
  renderMergeSortTab();
  renderKnapsackDpTab();
  renderRoutingTab();
  renderPerformanceTab();
}

function renderKpis() {
  const { plan } = state;
  document.getElementById("kpi-parcels").textContent = plan.input_count;
  document.getElementById("kpi-parcels-sub").textContent = `${plan.dijkstra.destinations.length} unique destinations packed`;

  document.getElementById("kpi-weight").textContent = `${plan.knapsack.total_weight} / ${plan.capacity}`;
  document.getElementById("kpi-weight-sub").textContent = `${plan.knapsack.selected.length} parcels selected`;

  document.getElementById("kpi-value").textContent = plan.knapsack.total_value;
  document.getElementById("kpi-distance").textContent = `${plan.tsp.total_distance} km`;
  document.getElementById("kpi-tour-sub").textContent =
    plan.tsp.route.length ? plan.tsp.route.join(" → ") : "No parcels fit capacity";
}

function priorityBadgeClass(p) {
  if (p >= 5) return "badge-pri-high";
  if (p >= 3) return "badge-pri-med";
  return "badge-pri-low";
}

function renderParcelManifest() {
  const tbody = document.getElementById("parcel-editor-body");
  const selectedIds = new Set(state.plan.knapsack.selected.map((p) => p.id));
  tbody.innerHTML = "";

  state.parcels.forEach((parcel, index) => {
    const tr = document.createElement("tr");
    const packed = selectedIds.has(parcel.id);
    tr.innerHTML = `
      <td><strong>${escapeHtml(parcel.id)}</strong></td>
      <td>
        <select class="cell-select" data-field="destination" data-idx="${index}">
          ${["A", "B", "C", "D", "E"]
            .map((n) => `<option value="${n}" ${parcel.destination === n ? "selected" : ""}>${n}</option>`)
            .join("")}
        </select>
      </td>
      <td><input class="cell-input" type="number" min="1" max="100" data-field="weight" data-idx="${index}" value="${parcel.weight}"></td>
      <td><input class="cell-input" type="number" min="0" max="9999" data-field="value" data-idx="${index}" value="${parcel.value}"></td>
      <td><input class="cell-input" type="number" min="1" max="20" data-field="priority" data-idx="${index}" value="${parcel.priority}"></td>
      <td><input class="cell-input" type="number" min="1" max="99" data-field="deadline" data-idx="${index}" value="${parcel.deadline}"></td>
      <td><span class="badge ${packed ? "badge-packed" : "badge-skipped"}">${packed ? "Packed" : "Skipped"}</span></td>
      <td><button class="btn-icon btn-danger-icon" data-delete-idx="${index}" title="Remove parcel">&times;</button></td>
    `;
    tbody.appendChild(tr);
  });
}

// -------------------- SVG Road Network & Tour Simulator --------------------

function getFlattenedTourEdges() {
  const edges = [];
  for (const leg of state.plan.tsp.legs) {
    const rp = leg.road_path;
    for (let i = 0; i < rp.length - 1; i++) {
      const u = rp[i];
      const v = rp[i + 1];
      edges.push({
        u,
        v,
        weight: state.graph[u][v],
        legLabel: `${leg.from} → ${leg.to}`,
      });
    }
  }
  return edges;
}

function getUndirectedEdges(graph) {
  const seen = new Set();
  const list = [];
  for (const [u, neighbors] of Object.entries(graph)) {
    for (const [v, w] of Object.entries(neighbors)) {
      const key = [u, v].sort().join("-");
      if (!seen.has(key)) {
        seen.add(key);
        list.push({ u, v, w, key });
      }
    }
  }
  return list;
}

function renderRoadGraph() {
  const edgesGroup = document.getElementById("svg-edges");
  const activeGroup = document.getElementById("svg-active-paths");
  const nodesGroup = document.getElementById("svg-nodes");
  const courierGroup = document.getElementById("svg-courier");

  edgesGroup.innerHTML = "";
  activeGroup.innerHTML = "";
  nodesGroup.innerHTML = "";
  courierGroup.innerHTML = "";

  const graph = state.plan.graph;
  const undirectedEdges = getUndirectedEdges(graph);
  const activeDestinations = new Set(state.plan.dijkstra.destinations);

  // Determine highlighted edges and courier position
  const highlightedEdgeKeys = new Set();
  let courierNode = "Depot";

  if (state.mapMode === "tour") {
    const flatEdges = getFlattenedTourEdges();
    const limit = Math.min(state.tourStepIndex, flatEdges.length);
    for (let i = 0; i < limit; i++) {
      highlightedEdgeKeys.add([flatEdges[i].u, flatEdges[i].v].sort().join("-"));
    }
    if (limit === 0 && flatEdges.length > 0) {
      // Show full planned tour lightly when reset
      flatEdges.forEach((e) => highlightedEdgeKeys.add([e.u, e.v].sort().join("-")));
    }
    if (limit > 0 && flatEdges[limit - 1]) {
      courierNode = flatEdges[limit - 1].v;
    }
  } else if (state.mapMode === "dijkstra") {
    const path = state.plan.dijkstra.all_paths.Depot[state.inspectedNode] || [];
    for (let i = 0; i < path.length - 1; i++) {
      highlightedEdgeKeys.add([path[i], path[i + 1]].sort().join("-"));
    }
    courierNode = state.inspectedNode;
  }

  // Draw base edges + labels
  for (const edge of undirectedEdges) {
    const p1 = NODE_POSITIONS[edge.u];
    const p2 = NODE_POSITIONS[edge.v];
    const isActive = highlightedEdgeKeys.has(edge.key);

    const line = svgEl("line", {
      x1: p1.x,
      y1: p1.y,
      x2: p2.x,
      y2: p2.y,
      stroke: isActive ? "#4f46e5" : "#cbd5e1",
      "stroke-width": isActive ? 4.5 : 2.2,
      "stroke-linecap": "round",
      opacity: isActive ? 0.95 : 0.8,
    });
    edgesGroup.appendChild(line);

    // Offset label slightly for crossing diagonals A-E / B-C
    let mx = (p1.x + p2.x) / 2;
    let my = (p1.y + p2.y) / 2;
    if ((edge.u === "A" && edge.v === "E") || (edge.u === "E" && edge.v === "A")) {
      mx -= 16;
      my -= 10;
    } else if ((edge.u === "B" && edge.v === "C") || (edge.u === "C" && edge.v === "B")) {
      mx += 16;
      my -= 10;
    }

    const labelBg = svgEl("rect", {
      x: mx - 14,
      y: my - 10,
      width: 28,
      height: 20,
      rx: 6,
      fill: isActive ? "#4f46e5" : "#ffffff",
      stroke: isActive ? "#4338ca" : "#cbd5e1",
      "stroke-width": 1,
    });
    const labelText = svgEl("text", {
      x: mx,
      y: my + 4,
      "text-anchor": "middle",
      "font-size": 11,
      "font-weight": 700,
      fill: isActive ? "#ffffff" : "#334155",
    });
    labelText.textContent = `${edge.w}`;
    edgesGroup.appendChild(labelBg);
    edgesGroup.appendChild(labelText);
  }

  // Draw directional dashes along active tour step
  if (state.mapMode === "tour" && state.tourStepIndex > 0) {
    const flatEdges = getFlattenedTourEdges();
    const currentEdge = flatEdges[state.tourStepIndex - 1];
    if (currentEdge) {
      const p1 = NODE_POSITIONS[currentEdge.u];
      const p2 = NODE_POSITIONS[currentEdge.v];
      const highlight = svgEl("line", {
        x1: p1.x,
        y1: p1.y,
        x2: p2.x,
        y2: p2.y,
        stroke: "#10b981",
        "stroke-width": 5.5,
        "stroke-linecap": "round",
        filter: "url(#glow)",
      });
      activeGroup.appendChild(highlight);
    }
  }

  // Draw Nodes
  for (const [name, pos] of Object.entries(NODE_POSITIONS)) {
    const isDepot = name === "Depot";
    const isStop = activeDestinations.has(name);
    const isInspected = state.mapMode === "dijkstra" && state.inspectedNode === name;

    const g = svgEl("g", { class: "graph-node" });
    g.addEventListener("click", () => {
      if (!isDepot) {
        state.inspectedNode = name;
        setMapMode("dijkstra");
      }
    });

    let fill = "#ffffff";
    let stroke = "#64748b";
    let textColor = "#0f172a";

    if (isDepot) {
      fill = "#0f172a";
      stroke = "#0f172a";
      textColor = "#ffffff";
    } else if (isInspected) {
      fill = "#4f46e5";
      stroke = "#312e81";
      textColor = "#ffffff";
    } else if (isStop) {
      fill = "#10b981";
      stroke = "#047857";
      textColor = "#ffffff";
    }

    const circle = svgEl("circle", {
      cx: pos.x,
      cy: pos.y,
      r: isDepot ? 26 : 22,
      fill,
      stroke,
      "stroke-width": 3,
    });
    const text = svgEl("text", {
      x: pos.x,
      y: pos.y + 4,
      "text-anchor": "middle",
      "font-size": isDepot ? 12 : 14,
      "font-weight": 800,
      fill: textColor,
    });
    text.textContent = name;
    g.appendChild(circle);
    g.appendChild(text);

    // Show stop order badge if in tour
    if (!isDepot && isStop && state.mapMode === "tour") {
      const visitIndex = state.plan.tsp.route.indexOf(name);
      if (visitIndex > 0) {
        const badge = svgEl("circle", {
          cx: pos.x + 18,
          cy: pos.y - 18,
          r: 10,
          fill: "#f59e0b",
          stroke: "#ffffff",
          "stroke-width": 2,
        });
        const badgeTxt = svgEl("text", {
          x: pos.x + 18,
          y: pos.y - 14,
          "text-anchor": "middle",
          "font-size": 10,
          "font-weight": 800,
          fill: "#ffffff",
        });
        badgeTxt.textContent = String(visitIndex);
        g.appendChild(badge);
        g.appendChild(badgeTxt);
      }
    }

    nodesGroup.appendChild(g);
  }

  // Courier ring marker when stepping tour
  if (state.mapMode === "tour" && state.tourStepIndex > 0) {
    const pos = NODE_POSITIONS[courierNode];
    const marker = svgEl("circle", {
      cx: pos.x,
      cy: pos.y,
      r: 31,
      fill: "none",
      stroke: "#f59e0b",
      "stroke-width": 3.5,
      "stroke-dasharray": "6 4",
    });
    courierGroup.appendChild(marker);
  }
}

function renderMapFooterControls() {
  const tourControls = document.getElementById("tour-controls");
  const dijkstraControls = document.getElementById("dijkstra-controls");
  const weightsControls = document.getElementById("weights-controls");

  tourControls.classList.toggle("hidden", state.mapMode !== "tour");
  dijkstraControls.classList.toggle("hidden", state.mapMode !== "dijkstra");
  weightsControls.classList.toggle("hidden", state.mapMode !== "weights");

  if (state.mapMode === "tour") {
    const flatEdges = getFlattenedTourEdges();
    const readout = document.getElementById("tour-status-pill");
    if (flatEdges.length === 0) {
      readout.textContent = "No parcels packed for delivery.";
    } else if (state.tourStepIndex === 0) {
      readout.textContent = `Planned Tour: ${state.plan.tsp.route.join(" → ")} (${state.plan.tsp.total_distance} km)`;
    } else {
      const done = flatEdges.slice(0, state.tourStepIndex);
      const distSoFar = done.reduce((acc, e) => acc + e.weight, 0);
      const cur = done[done.length - 1];
      readout.textContent = `Step ${state.tourStepIndex}/${flatEdges.length}: ${cur.u} → ${cur.v} (+${cur.weight} km) | Total: ${distSoFar} km`;
    }
    document.getElementById("btn-tour-play").textContent = state.tourPlaying ? "Pause" : "Play Tour";
  } else if (state.mapMode === "dijkstra") {
    const chipGroup = document.getElementById("dijkstra-node-buttons");
    chipGroup.innerHTML = "";
    ["A", "B", "C", "D", "E"].forEach((node) => {
      const btn = document.createElement("button");
      btn.className = `node-chip ${state.inspectedNode === node ? "active" : ""}`;
      btn.textContent = node;
      btn.addEventListener("click", () => {
        state.inspectedNode = node;
        renderRoadGraph();
        renderMapFooterControls();
      });
      chipGroup.appendChild(btn);
    });
    const dist = state.plan.dijkstra.all_distances.Depot[state.inspectedNode];
    const path = state.plan.dijkstra.all_paths.Depot[state.inspectedNode] || [];
    document.getElementById("dijkstra-readout").textContent =
      `Depot → ${state.inspectedNode}: ${dist} km (${path.join(" → ")})`;
  } else if (state.mapMode === "weights") {
    const grid = document.getElementById("edge-weights-grid");
    grid.innerHTML = "";
    for (const edge of getUndirectedEdges(state.graph)) {
      const item = document.createElement("label");
      item.className = "edge-weight-item";
      item.innerHTML = `<span>${edge.u}–${edge.v}</span><input type="number" min="1" max="99" value="${edge.w}" />`;
      const input = item.querySelector("input");
      input.addEventListener("change", () => {
        const val = Math.max(1, parseInt(input.value, 10) || 1);
        state.graph[edge.u][edge.v] = val;
        state.graph[edge.v][edge.u] = val;
        recomputePlan();
      });
      grid.appendChild(item);
    }
  }
}

function setMapMode(mode) {
  state.mapMode = mode;
  if (mode !== "tour") stopTourAnimation();
  document.querySelectorAll(".seg-btn").forEach((b) => {
    b.classList.toggle("active", b.dataset.mapMode === mode);
  });
  renderRoadGraph();
  renderMapFooterControls();
}

function stepTour() {
  const flatEdges = getFlattenedTourEdges();
  if (flatEdges.length === 0) return;
  if (state.tourStepIndex >= flatEdges.length) {
    state.tourStepIndex = 0;
  } else {
    state.tourStepIndex += 1;
  }
  renderRoadGraph();
  renderMapFooterControls();
}

function toggleTourPlayback() {
  const flatEdges = getFlattenedTourEdges();
  if (flatEdges.length === 0) return;
  if (state.tourPlaying) {
    stopTourAnimation();
    renderMapFooterControls();
    return;
  }
  if (state.tourStepIndex >= flatEdges.length) {
    state.tourStepIndex = 0;
  }
  state.tourPlaying = true;
  renderMapFooterControls();
  state.tourTimer = setInterval(() => {
    if (state.tourStepIndex >= flatEdges.length) {
      stopTourAnimation();
      renderMapFooterControls();
      return;
    }
    state.tourStepIndex += 1;
    renderRoadGraph();
    renderMapFooterControls();
  }, 900);
}

function stopTourAnimation() {
  state.tourPlaying = false;
  if (state.tourTimer) {
    clearInterval(state.tourTimer);
    state.tourTimer = null;
  }
}

// -------------------- Pipeline Tabs Rendering --------------------

function renderOverviewTab() {
  const { plan } = state;

  const sortedBox = document.getElementById("overview-sorted-list");
  sortedBox.innerHTML = plan.sorted_parcels
    .map(
      (p, i) => `
      <div class="mini-item">
        <span><strong>#${i + 1} ${escapeHtml(p.id)}</strong> &rarr; ${p.destination}</span>
        <span>Pri ${p.priority} &bull; Due ${p.deadline}</span>
      </div>`
    )
    .join("");

  const ksBox = document.getElementById("overview-knapsack-list");
  ksBox.innerHTML =
    plan.knapsack.selected.length === 0
      ? `<div class="mini-item"><span>No parcels fit capacity ${plan.capacity}</span></div>`
      : plan.knapsack.selected
          .map(
            (p) => `
          <div class="mini-item">
            <span><strong>${escapeHtml(p.id)}</strong> (wt ${p.weight})</span>
            <span class="badge badge-packed">val ${p.value}</span>
          </div>`
          )
          .join("");

  const djBox = document.getElementById("overview-dijkstra-list");
  djBox.innerHTML =
    plan.dijkstra.shortest_paths.length === 0
      ? `<div class="mini-item"><span>No active destinations</span></div>`
      : plan.dijkstra.shortest_paths
          .map(
            (sp) => `
          <div class="mini-item">
            <span><strong>Depot &rarr; ${sp.destination}</strong> (${sp.distance} km)</span>
            <code>${sp.path.join("→")}</code>
          </div>`
          )
          .join("");

  const tspBox = document.getElementById("overview-tsp-list");
  tspBox.innerHTML =
    plan.tsp.legs.length === 0
      ? `<div class="mini-item"><span>No delivery tour</span></div>`
      : plan.tsp.legs
          .map(
            (leg, idx) => `
          <div class="mini-item">
            <span>${idx + 1}. ${leg.from} &rarr; ${leg.to}</span>
            <strong>${leg.distance} km</strong>
          </div>`
          )
          .join("") +
        `<div class="mini-item"><strong>Total Tour</strong><strong>${plan.tsp.total_distance} km</strong></div>`;
}

function renderMergeSortTab() {
  const { plan } = state;
  const selectedIds = new Set(plan.knapsack.selected.map((p) => p.id));
  const tbody = document.getElementById("mergesort-table-body");
  tbody.innerHTML = plan.sorted_parcels
    .map((p, idx) => {
      const packed = selectedIds.has(p.id);
      return `
        <tr>
          <td>#${idx + 1}</td>
          <td><strong>${escapeHtml(p.id)}</strong></td>
          <td><span class="badge ${priorityBadgeClass(p.priority)}">Priority ${p.priority}</span></td>
          <td>${p.deadline}</td>
          <td>Node ${p.destination}</td>
          <td>${p.weight}</td>
          <td>${p.value}</td>
          <td><span class="badge ${packed ? "badge-packed" : "badge-skipped"}">${packed ? "Selected" : "Not Selected"}</span></td>
        </tr>`;
    })
    .join("");
}

function renderKnapsackDpTab() {
  const { sorted_parcels, capacity, knapsack } = state.plan;
  const dp = knapsack.dp_table;
  const table = document.getElementById("dp-matrix-table");
  const traceSet = new Set(knapsack.trace_cells.map(([i, w]) => `${i}-${w}`));

  let html = "<thead><tr><th>Item (i) \\ Cap (w)</th>";
  for (let w = 0; w <= capacity; w++) {
    html += `<th>${w}</th>`;
  }
  html += "</tr></thead><tbody>";

  for (let i = 0; i < dp.length; i++) {
    const label =
      i === 0
        ? "0 (Empty)"
        : `${i}: ${escapeHtml(sorted_parcels[i - 1].id)} (w=${sorted_parcels[i - 1].weight}, v=${sorted_parcels[i - 1].value})`;
    html += `<tr><th class="dp-row-label">${label}</th>`;
    for (let w = 0; w <= capacity; w++) {
      const isTrace = traceSet.has(`${i}-${w}`);
      const isSelected =
        state.selectedDpCell && state.selectedDpCell[0] === i && state.selectedDpCell[1] === w;
      html += `<td class="dp-cell ${isTrace ? "dp-trace" : ""} ${isSelected ? "dp-selected-cell" : ""}" data-i="${i}" data-w="${w}">${dp[i][w]}</td>`;
    }
    html += "</tr>";
  }
  html += "</tbody>";
  table.innerHTML = html;

  table.querySelectorAll(".dp-cell").forEach((cell) => {
    cell.addEventListener("click", () => {
      const i = parseInt(cell.dataset.i, 10);
      const w = parseInt(cell.dataset.w, 10);
      state.selectedDpCell = [i, w];
      renderKnapsackDpTab();
      inspectDpCell(i, w);
    });
  });

  if (state.selectedDpCell) {
    inspectDpCell(state.selectedDpCell[0], state.selectedDpCell[1]);
  } else {
    document.getElementById("dp-inspector").innerHTML =
      `Optimal value at <code>dp[${sorted_parcels.length}][${capacity}] = ${knapsack.total_value}</code>. Click any cell to inspect its DP transition.`;
  }
}

function inspectDpCell(i, w) {
  const { sorted_parcels, knapsack } = state.plan;
  const dp = knapsack.dp_table;
  const inspector = document.getElementById("dp-inspector");

  if (i === 0) {
    inspector.innerHTML = `Base case: <code>dp[0][${w}] = 0</code> (0 parcels considered).`;
    return;
  }

  const parcel = sorted_parcels[i - 1];
  const excludeVal = dp[i - 1][w];
  if (parcel.weight > w) {
    inspector.innerHTML =
      `<strong>${escapeHtml(parcel.id)}</strong> has weight <code>${parcel.weight}</code> &gt; current capacity <code>${w}</code>, so it cannot be included. ` +
      `<code>dp[${i}][${w}] = dp[${i - 1}][${w}] = ${excludeVal}</code>.`;
  } else {
    const includeVal = parcel.value + dp[i - 1][w - parcel.weight];
    const took = includeVal > excludeVal;
    inspector.innerHTML =
      `Parcel <strong>${escapeHtml(parcel.id)}</strong> (w=${parcel.weight}, v=${parcel.value}) at capacity <code>${w}</code>: ` +
      `Exclude = <code>dp[${i - 1}][${w}] = ${excludeVal}</code> vs Include = <code>${parcel.value} + dp[${i - 1}][${w - parcel.weight}] = ${includeVal}</code> &rarr; ` +
      `<strong>${took ? "INCLUDE" : "EXCLUDE"}</strong> (<code>dp[${i}][${w}] = ${dp[i][w]}</code>).`;
  }
}

function renderRoutingTab() {
  const { dijkstra, tsp } = state.plan;

  const djBody = document.getElementById("dijkstra-table-body");
  if (dijkstra.shortest_paths.length === 0) {
    djBody.innerHTML = `<tr><td colspan="3">No selected destinations.</td></tr>`;
  } else {
    djBody.innerHTML = dijkstra.shortest_paths
      .map(
        (sp) => `
        <tr class="row-clickable" data-inspect-node="${sp.destination}">
          <td><strong>${sp.destination}</strong></td>
          <td>${sp.distance} km</td>
          <td><code>${sp.path.join(" → ")}</code></td>
        </tr>`
      )
      .join("");
    djBody.querySelectorAll("[data-inspect-node]").forEach((row) => {
      row.addEventListener("click", () => {
        state.inspectedNode = row.dataset.inspectNode;
        setMapMode("dijkstra");
      });
    });
  }

  const tspBody = document.getElementById("tsp-legs-body");
  if (tsp.legs.length === 0) {
    tspBody.innerHTML = `<tr><td colspan="4">No tour generated.</td></tr>`;
  } else {
    tspBody.innerHTML =
      tsp.legs
        .map(
          (leg, i) => `
        <tr>
          <td>#${i + 1}</td>
          <td><strong>${leg.from} &rarr; ${leg.to}</strong></td>
          <td><code>${leg.road_path.join(" → ")}</code></td>
          <td>${leg.distance} km</td>
        </tr>`
        )
        .join("") +
      `<tr><td colspan="3"><strong>Total Tour Distance</strong></td><td><strong>${tsp.total_distance} km</strong></td></tr>`;
  }

  // All-pairs shortest distance matrix
  const nodes = Object.keys(dijkstra.all_distances);
  const apspTable = document.getElementById("apsp-matrix-table");
  let html = "<thead><tr><th>From \\ To</th>" + nodes.map((n) => `<th>${n}</th>`).join("") + "</tr></thead><tbody>";
  for (const src of nodes) {
    html += `<tr><th>${src}</th>`;
    for (const dst of nodes) {
      html += `<td>${dijkstra.all_distances[src][dst]}</td>`;
    }
    html += "</tr>";
  }
  html += "</tbody>";
  apspTable.innerHTML = html;
}

function renderPerformanceTab() {
  const rows = state.runtimeResults;
  const tbody = document.getElementById("runtime-table-body");
  tbody.innerHTML = rows
    .map(
      (r) => `
      <tr>
        <td><strong>n = ${r.input_size}</strong></td>
        <td>${(r.merge_sort_seconds * 1000).toFixed(4)} ms</td>
        <td>${(r.knapsack_seconds * 1000).toFixed(4)} ms</td>
        <td>${(r.dijkstra_seconds * 1000).toFixed(4)} ms</td>
      </tr>`
    )
    .join("");

  renderRuntimeChart(rows);
}

function renderRuntimeChart(rows) {
  const svg = document.getElementById("runtime-chart-svg");
  svg.innerHTML = "";
  if (!rows.length) return;

  const width = 580;
  const height = 280;
  const pad = { top: 28, right: 24, bottom: 42, left: 60 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;

  const maxY = Math.max(
    ...rows.flatMap((r) => [r.merge_sort_seconds, r.knapsack_seconds, r.dijkstra_seconds])
  ) * 1.15;

  const xPos = (idx) =>
    rows.length === 1 ? pad.left + plotW / 2 : pad.left + (idx / (rows.length - 1)) * plotW;
  const yPos = (val) => pad.top + plotH - (val / (maxY || 1)) * plotH;

  // Grid lines
  for (let t = 0; t <= 4; t++) {
    const val = (maxY * t) / 4;
    const y = yPos(val);
    svg.appendChild(
      svgEl("line", { x1: pad.left, y1: y, x2: width - pad.right, y2: y, stroke: "#e2e8f0", "stroke-width": 1 })
    );
    const lbl = svgEl("text", { x: pad.left - 8, y: y + 4, "text-anchor": "end", "font-size": 10, fill: "#64748b" });
    lbl.textContent = `${(val * 1000).toFixed(2)}ms`;
    svg.appendChild(lbl);
  }

  // X-axis labels
  rows.forEach((r, idx) => {
    const x = xPos(idx);
    const lbl = svgEl("text", {
      x,
      y: height - 16,
      "text-anchor": "middle",
      "font-size": 11,
      "font-weight": 600,
      fill: "#475569",
    });
    lbl.textContent = `n=${r.input_size}`;
    svg.appendChild(lbl);
  });

  const series = [
    { key: "knapsack_seconds", label: "0/1 Knapsack", color: "#4f46e5" },
    { key: "merge_sort_seconds", label: "Merge Sort", color: "#059669" },
    { key: "dijkstra_seconds", label: "Dijkstra", color: "#d97706" },
  ];

  series.forEach((s, sIdx) => {
    const pts = rows.map((r, idx) => `${xPos(idx)},${yPos(r[s.key])}`).join(" ");
    svg.appendChild(
      svgEl("polyline", { fill: "none", stroke: s.color, "stroke-width": 2.8, points: pts })
    );
    rows.forEach((r, idx) => {
      svg.appendChild(
        svgEl("circle", { cx: xPos(idx), cy: yPos(r[s.key]), r: 4, fill: s.color, stroke: "#fff", "stroke-width": 1.5 })
      );
    });

    // Legend
    const lx = pad.left + sIdx * 135;
    svg.appendChild(svgEl("rect", { x: lx, y: 6, width: 12, height: 12, rx: 3, fill: s.color }));
    const lt = svgEl("text", { x: lx + 17, y: 16, "font-size": 11, "font-weight": 600, fill: "#334155" });
    lt.textContent = s.label;
    svg.appendChild(lt);
  });
}

// -------------------- Event Handlers & Utilities --------------------

function svgEl(tag, attrs = {}) {
  const el = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [k, v] of Object.entries(attrs)) {
    el.setAttribute(k, String(v));
  }
  return el;
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function bindEvents() {
  document.getElementById("btn-dismiss-error").addEventListener("click", clearError);

  // Capacity slider & numeric input
  const capRange = document.getElementById("capacity-range");
  const capNumber = document.getElementById("capacity-number");
  capRange.addEventListener("input", () => {
    state.capacity = parseInt(capRange.value, 10) || 0;
    capNumber.value = state.capacity;
    recomputePlan();
  });
  capNumber.addEventListener("change", () => {
    state.capacity = Math.max(0, Math.min(200, parseInt(capNumber.value, 10) || 0));
    syncCapacityInputs();
    recomputePlan();
  });

  // Add parcel
  document.getElementById("add-parcel-form").addEventListener("submit", (e) => {
    e.preventDefault();
    const idInput = document.getElementById("new-id");
    const pid = idInput.value.trim() || `P${String(state.parcels.length + 1).padStart(2, "0")}`;
    const newParcel = {
      id: pid,
      destination: document.getElementById("new-dest").value,
      weight: Math.max(1, parseInt(document.getElementById("new-weight").value, 10) || 1),
      value: Math.max(0, parseInt(document.getElementById("new-value").value, 10) || 0),
      priority: Math.max(1, parseInt(document.getElementById("new-priority").value, 10) || 1),
      deadline: Math.max(1, parseInt(document.getElementById("new-deadline").value, 10) || 1),
    };
    state.parcels.push(newParcel);
    idInput.value = "";
    recomputePlan();
  });

  // Inline table edits & delete
  document.getElementById("parcel-editor-body").addEventListener("change", (e) => {
    const target = e.target;
    const idx = parseInt(target.dataset.idx, 10);
    const field = target.dataset.field;
    if (Number.isNaN(idx) || !field) return;

    if (field === "destination") {
      state.parcels[idx].destination = target.value;
    } else {
      const minVal = field === "value" ? 0 : 1;
      state.parcels[idx][field] = Math.max(minVal, parseInt(target.value, 10) || minVal);
    }
    recomputePlan();
  });

  document.getElementById("parcel-editor-body").addEventListener("click", (e) => {
    const btn = e.target.closest("[data-delete-idx]");
    if (!btn) return;
    const idx = parseInt(btn.dataset.deleteIdx, 10);
    state.parcels.splice(idx, 1);
    recomputePlan();
  });

  // Segmented map mode buttons
  document.querySelectorAll(".seg-btn").forEach((btn) => {
    btn.addEventListener("click", () => setMapMode(btn.dataset.mapMode));
  });

  // Tour playback buttons
  document.getElementById("btn-tour-play").addEventListener("click", toggleTourPlayback);
  document.getElementById("btn-tour-step").addEventListener("click", () => {
    stopTourAnimation();
    stepTour();
  });
  document.getElementById("btn-tour-reset").addEventListener("click", () => {
    stopTourAnimation();
    state.tourStepIndex = 0;
    renderRoadGraph();
    renderMapFooterControls();
  });

  // Reset default roads
  document.getElementById("btn-reset-graph").addEventListener("click", () => {
    state.graph = structuredClone(DEFAULT_GRAPH);
    recomputePlan();
  });

  // Pipeline Tabs
  document.querySelectorAll(".tab-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".tab-btn").forEach((b) => b.classList.remove("active"));
      document.querySelectorAll(".tab-panel").forEach((p) => p.classList.remove("active"));
      btn.classList.add("active");
      document.getElementById(`tab-${btn.dataset.tab}`).classList.add("active");
    });
  });

  // Topbar actions
  document.getElementById("btn-reset").addEventListener("click", () => {
    state.parcels = structuredClone(DEFAULT_PARCELS);
    state.capacity = 12;
    state.graph = structuredClone(DEFAULT_GRAPH);
    state.selectedDpCell = null;
    syncCapacityInputs();
    recomputePlan();
  });

  document.getElementById("btn-randomize").addEventListener("click", () => {
    const nodes = ["A", "B", "C", "D", "E"];
    state.parcels = Array.from({ length: 8 }, (_, i) => ({
      id: `P${String(i + 1).padStart(2, "0")}`,
      destination: nodes[Math.floor(Math.random() * nodes.length)],
      weight: 1 + Math.floor(Math.random() * 6),
      value: 30 + Math.floor(Math.random() * 100),
      priority: 1 + Math.floor(Math.random() * 5),
      deadline: 1 + Math.floor(Math.random() * 6),
    }));
    state.selectedDpCell = null;
    recomputePlan();
  });

  // CSV Import / Export
  document.getElementById("csv-upload").addEventListener("change", (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const lines = String(reader.result)
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter(Boolean);
        if (lines.length < 2) throw new Error("CSV must have header and at least one parcel row.");
        const headers = lines[0].split(",").map((h) => h.trim().toLowerCase());
        const parsed = lines.slice(1).map((line) => {
          const cols = line.split(",").map((c) => c.trim());
          const row = Object.fromEntries(headers.map((h, i) => [h, cols[i]]));
          return {
            id: row.id,
            destination: row.destination.toUpperCase(),
            weight: parseInt(row.weight, 10),
            value: parseInt(row.value, 10),
            priority: parseInt(row.priority, 10),
            deadline: parseInt(row.deadline, 10),
          };
        });
        state.parcels = parsed;
        state.selectedDpCell = null;
        recomputePlan();
      } catch (err) {
        showError(`CSV import error: ${err.message}`);
      }
      e.target.value = "";
    };
    reader.readAsText(file);
  });

  document.getElementById("btn-download-csv").addEventListener("click", () => {
    const header = "id,destination,weight,value,priority,deadline";
    const rows = state.parcels.map(
      (p) => `${p.id},${p.destination},${p.weight},${p.value},${p.priority},${p.deadline}`
    );
    downloadFile("parcels.csv", [header, ...rows].join("\n"), "text/csv");
  });

  document.getElementById("btn-export-txt").addEventListener("click", () => {
    if (!state.plan) return;
    const { plan } = state;
    const lines = [
      "========== MINI-COURIER PLANNER ==========",
      `Total parcels received: ${plan.input_count}`,
      "",
      "1. PARCEL PRIORITIZATION (Merge Sort)",
      ...plan.sorted_parcels.map(
        (p) => `${p.id}: priority=${p.priority}, deadline=${p.deadline}, destination=${p.destination}`
      ),
      "",
      `2. OPTIMAL PACKING (0/1 Knapsack, capacity=${plan.capacity})`,
      ...plan.knapsack.selected.map((p) => `${p.id}: weight=${p.weight}, value=${p.value}`),
      `Total selected weight: ${plan.knapsack.total_weight}`,
      `Maximum parcel value: ${plan.knapsack.total_value}`,
      "",
      "3. SHORTEST PATHS (Dijkstra)",
      ...plan.dijkstra.shortest_paths.map(
        (sp) => `Depot -> ${sp.destination}: ${sp.distance} km | Path: ${sp.path.join(" -> ")}`
      ),
      "",
      "4. DELIVERY TOUR (Nearest Neighbor TSP Approximation)",
      plan.tsp.route.length ? plan.tsp.route.join(" -> ") : "No parcels fit capacity.",
      `Total tour distance (including return to depot): ${plan.tsp.total_distance} km`,
      "==========================================",
    ];
    downloadFile("courier_plan_report.txt", lines.join("\n"), "text/plain");
  });

  // Live Python benchmark
  document.getElementById("btn-run-benchmark").addEventListener("click", async () => {
    const btn = document.getElementById("btn-run-benchmark");
    if (!state.backendOnline) {
      showError("Live Python benchmark requires running `python server.py`. Showing cached results.");
      return;
    }
    btn.disabled = true;
    btn.textContent = "Running Benchmark...";
    try {
      const res = await fetch("/api/benchmark");
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Benchmark failed");
      state.runtimeResults = data.runtime_results;
      renderPerformanceTab();
    } catch (err) {
      showError(err.message);
    } finally {
      btn.disabled = false;
      btn.textContent = "Run Live Python Benchmark";
    }
  });
}

function downloadFile(filename, content, mimeType) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

bindEvents();
initApp();
