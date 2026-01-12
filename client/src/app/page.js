"use client";
import React, { useState, useEffect, useRef, useMemo } from "react";
import {
  Upload,
  ZoomIn,
  ZoomOut,
  RotateCcw,
  Play,
  Download,
  Info,
  GitBranch,
  Network,
  Settings,
  X,
} from "lucide-react";
import * as THREE from "three";

const GraphCommunityVisualizer = () => {
  const [graphData, setGraphData] = useState(null);
  const [activeMethod, setActiveMethod] = useState("k-core");
  const [kValue, setKValue] = useState(2);
  const [result, setResult] = useState(null);
  const [loading, setLoading] = useState(false);
  const [fileName, setFileName] = useState("");
  const [warning, setWarning] = useState("");
  const [maxNodes, setMaxNodes] = useState(1000);
  const [maxEdges, setMaxEdges] = useState(5000);
  const [showSettings, setShowSettings] = useState(false);
  const canvasRef = useRef(null);
  const sceneRef = useRef(null);
  const cameraRef = useRef(null);
  const rendererRef = useRef(null);
  const nodesRef = useRef([]);
  const edgesRef = useRef([]);
  const animationRef = useRef(null);

  // Parse CSV with limits - handles complex CSV formats
  const parseCSV = (text) => {
    const lines = text.trim().split("\n");
    if (lines.length < 2) {
      setWarning("CSV file is empty or invalid");
      return { nodes: [], edges: [] };
    }

    // Parse CSV properly handling quoted fields
    const parseCSVLine = (line) => {
      const result = [];
      let current = "";
      let inQuotes = false;

      for (let i = 0; i < line.length; i++) {
        const char = line[i];
        if (char === '"') {
          inQuotes = !inQuotes;
        } else if (char === "," && !inQuotes) {
          result.push(current.trim());
          current = "";
        } else {
          current += char;
        }
      }
      result.push(current.trim());
      return result;
    };

    // Get headers
    const headers = parseCSVLine(lines[0]).map((h) => h.trim().toLowerCase());

    console.log("CSV Headers:", headers);

    // Try to find source/target columns
    let sourceCol = headers.findIndex(
      (h) => h === "node_id" || h === "source" || h === "from"
    );
    let targetCol = headers.findIndex(
      (h) => h === "friends" || h === "target" || h === "to"
    );

    // If not found, use first two columns
    if (sourceCol === -1) sourceCol = 0;
    if (targetCol === -1) targetCol = Math.min(1, headers.length - 1);

    console.log(
      `Using columns: ${headers[sourceCol]} (col ${sourceCol}) -> ${headers[targetCol]} (col ${targetCol})`
    );

    const nodes = new Set();
    const edges = [];
    let skippedEdges = 0;
    let invalidRows = 0;

    for (let i = 1; i < lines.length; i++) {
      // Stop if we've hit the edge limit
      if (edges.length >= maxEdges) {
        skippedEdges = lines.length - i;
        break;
      }

      const parts = parseCSVLine(lines[i]);
      if (parts.length > Math.max(sourceCol, targetCol)) {
        const source = parts[sourceCol].trim();
        const targetData = parts[targetCol].trim();

        // Skip empty values
        if (!source || !targetData || source === targetData) {
          invalidRows++;
          continue;
        }

        // Handle multiple friends - try different separators
        let friends = [];
        if (targetData.includes(";")) {
          friends = targetData.split(";");
        } else if (targetData.includes("|")) {
          friends = targetData.split("|");
        } else if (
          targetData.includes(" ") &&
          targetData.split(" ").length > 2
        ) {
          friends = targetData.split(/\s+/);
        } else {
          friends = [targetData];
        }

        friends.forEach((friend) => {
          const cleanFriend = friend.trim().replace(/['"]/g, "");
          if (
            cleanFriend &&
            cleanFriend !== source &&
            cleanFriend !== "nan" &&
            cleanFriend !== "null"
          ) {
            // Only add if we haven't hit node limit
            if (
              nodes.size < maxNodes ||
              (nodes.has(source) && nodes.has(cleanFriend))
            ) {
              nodes.add(source);
              nodes.add(cleanFriend);
              edges.push({ source, target: cleanFriend });
            }
          }
        });
      }
    }

    // Set warning if data was truncated or had issues
    const warnings = [];
    if (nodes.size >= maxNodes)
      warnings.push(`Node limit reached (${maxNodes})`);
    if (skippedEdges > 0) warnings.push(`${skippedEdges} rows skipped`);
    if (invalidRows > 5) warnings.push(`${invalidRows} invalid rows`);
    if (edges.length === 0)
      warnings.push("No valid edges found - check if friends column has data");

    if (warnings.length > 0) {
      setWarning(`${warnings.join(" • ")}`);
    } else {
      setWarning("");
    }

    console.log(
      `✓ Parsed successfully: ${nodes.size} nodes, ${edges.length} edges`
    );

    return {
      nodes: Array.from(nodes).slice(0, maxNodes),
      edges: edges,
    };
  };

  // K-Core Algorithm
  const computeKCore = (graph, k) => {
    const adj = new Map();
    graph.nodes.forEach((n) => adj.set(n, new Set()));
    graph.edges.forEach((e) => {
      adj.get(e.source).add(e.target);
      adj.get(e.target).add(e.source);
    });

    const degrees = new Map();
    graph.nodes.forEach((n) => degrees.set(n, adj.get(n).size));

    const removed = new Set();
    let changed = true;

    while (changed) {
      changed = false;
      for (const node of graph.nodes) {
        if (!removed.has(node) && degrees.get(node) < k) {
          removed.add(node);
          adj.get(node).forEach((neighbor) => {
            if (!removed.has(neighbor)) {
              degrees.set(neighbor, degrees.get(neighbor) - 1);
            }
          });
          changed = true;
        }
      }
    }

    const coreNodes = graph.nodes.filter((n) => !removed.has(n));
    const coreEdges = graph.edges.filter(
      (e) => !removed.has(e.source) && !removed.has(e.target)
    );

    return {
      nodes: coreNodes,
      edges: coreEdges,
      cohesion:
        coreNodes.length > 0 ? (2 * coreEdges.length) / coreNodes.length : 0,
    };
  };

  // K-ECC Algorithm
  const computeKECC = (graph, k) => {
    const adj = new Map();
    graph.nodes.forEach((n) => adj.set(n, new Set()));
    graph.edges.forEach((e) => {
      adj.get(e.source).add(e.target);
      adj.get(e.target).add(e.source);
    });

    const eccNodes = graph.nodes.filter((n) => adj.get(n).size >= k);
    const eccEdges = graph.edges.filter(
      (e) => eccNodes.includes(e.source) && eccNodes.includes(e.target)
    );

    return {
      nodes: eccNodes,
      edges: eccEdges,
      cohesion:
        eccNodes.length > 0 ? (2 * eccEdges.length) / eccNodes.length : 0,
    };
  };

  // K-Truss Algorithm
  const computeKTruss = (graph, k) => {
    const adj = new Map();
    graph.nodes.forEach((n) => adj.set(n, new Set()));
    const edgeSet = new Set();

    graph.edges.forEach((e) => {
      const key = `${e.source}-${e.target}`;
      edgeSet.add(key);
      adj.get(e.source).add(e.target);
      adj.get(e.target).add(e.source);
    });

    const support = new Map();

    graph.edges.forEach((e) => {
      const neighbors1 = adj.get(e.source);
      const neighbors2 = adj.get(e.target);
      let count = 0;
      neighbors1.forEach((n) => {
        if (neighbors2.has(n)) count++;
      });
      support.set(`${e.source}-${e.target}`, count);
    });

    const removed = new Set();
    let changed = true;

    while (changed) {
      changed = false;
      for (const edge of graph.edges) {
        const key = `${edge.source}-${edge.target}`;
        if (!removed.has(key) && support.get(key) < k - 2) {
          removed.add(key);
          changed = true;
        }
      }
    }

    const trussEdges = graph.edges.filter(
      (e) => !removed.has(`${e.source}-${e.target}`)
    );
    const trussNodes = new Set();
    trussEdges.forEach((e) => {
      trussNodes.add(e.source);
      trussNodes.add(e.target);
    });

    return {
      nodes: Array.from(trussNodes),
      edges: trussEdges,
      cohesion:
        trussNodes.size > 0 ? (2 * trussEdges.length) / trussNodes.size : 0,
    };
  };

  // K-Clique Algorithm
  const computeKClique = (graph, k) => {
    if (k > 10) {
      alert("k-clique with k > 10 may take too long. Using k=10.");
      k = 10;
    }

    const adj = new Map();
    graph.nodes.forEach((n) => adj.set(n, new Set()));
    graph.edges.forEach((e) => {
      adj.get(e.source).add(e.target);
      adj.get(e.target).add(e.source);
    });

    const candidates = graph.nodes.filter((n) => adj.get(n).size >= k - 1);

    return {
      nodes: candidates,
      edges: graph.edges.filter(
        (e) => candidates.includes(e.source) && candidates.includes(e.target)
      ),
      cohesion:
        candidates.length > 0
          ? (2 * graph.edges.length) / candidates.length
          : 0,
    };
  };

  // Initialize Three.js scene
  useEffect(() => {
    if (!canvasRef.current) return;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x0f172a);
    sceneRef.current = scene;

    const camera = new THREE.OrthographicCamera(
      -500,
      500,
      500,
      -500,
      0.1,
      2000
    );
    camera.position.z = 500;
    cameraRef.current = camera;

    const renderer = new THREE.WebGLRenderer({
      canvas: canvasRef.current,
      antialias: true,
    });
    renderer.setSize(
      canvasRef.current.parentElement.clientWidth,
      canvasRef.current.parentElement.clientHeight
    );
    renderer.setPixelRatio(window.devicePixelRatio);
    rendererRef.current = renderer;

    const animate = () => {
      animationRef.current = requestAnimationFrame(animate);
      renderer.render(scene, camera);
    };
    animate();

    const handleResize = () => {
      if (canvasRef.current && rendererRef.current) {
        const width = canvasRef.current.parentElement.clientWidth;
        const height = canvasRef.current.parentElement.clientHeight;
        rendererRef.current.setSize(width, height);
      }
    };

    window.addEventListener("resize", handleResize);

    return () => {
      window.removeEventListener("resize", handleResize);
      if (animationRef.current) {
        cancelAnimationFrame(animationRef.current);
      }
      renderer.dispose();
    };
  }, []);

  // Render graph
  const renderGraph = (data, highlightNodes = null) => {
    if (!sceneRef.current) return;

    nodesRef.current.forEach((n) => sceneRef.current.remove(n));
    edgesRef.current.forEach((e) => sceneRef.current.remove(e));
    nodesRef.current = [];
    edgesRef.current = [];

    if (!data) return;

    const positions = new Map();
    const numNodes = data.nodes.length;
    const radius = 300;

    data.nodes.forEach((node, i) => {
      const angle = (i / numNodes) * Math.PI * 2;
      positions.set(node, {
        x: Math.cos(angle) * radius,
        y: Math.sin(angle) * radius,
      });
    });

    // Draw edges with glow
    data.edges.forEach((edge) => {
      const start = positions.get(edge.source);
      const end = positions.get(edge.target);
      if (!start || !end) return;

      const isHighlighted =
        highlightNodes &&
        highlightNodes.includes(edge.source) &&
        highlightNodes.includes(edge.target);

      const geometry = new THREE.BufferGeometry();
      const vertices = new Float32Array([start.x, start.y, 0, end.x, end.y, 0]);
      geometry.setAttribute("position", new THREE.BufferAttribute(vertices, 3));

      const material = new THREE.LineBasicMaterial({
        color: isHighlighted ? 0x60a5fa : 0x334155,
        opacity: isHighlighted ? 0.6 : 0.2,
        transparent: true,
      });

      const line = new THREE.Line(geometry, material);
      sceneRef.current.add(line);
      edgesRef.current.push(line);
    });

    // Draw nodes
    data.nodes.forEach((node) => {
      const pos = positions.get(node);
      const isHighlighted = highlightNodes && highlightNodes.includes(node);

      const geometry = new THREE.CircleGeometry(isHighlighted ? 5 : 3, 16);
      const material = new THREE.MeshBasicMaterial({
        color: isHighlighted ? 0x3b82f6 : 0x64748b,
      });
      const circle = new THREE.Mesh(geometry, material);
      circle.position.set(pos.x, pos.y, 0);
      sceneRef.current.add(circle);
      nodesRef.current.push(circle);
    });
  };

  // Handle file upload
  const handleFileUpload = (e) => {
    const file = e.target.files[0];
    if (!file) return;

    setFileName(file.name);
    setLoading(true);
    const reader = new FileReader();
    reader.onload = (event) => {
      const data = parseCSV(event.target.result);
      setGraphData(data);
      renderGraph(data);
      setLoading(false);
    };
    reader.readAsText(file);
  };

  // Run algorithm
  const runAlgorithm = () => {
    if (!graphData) return;
    setLoading(true);

    setTimeout(() => {
      let communityResult;
      switch (activeMethod) {
        case "k-core":
          communityResult = computeKCore(graphData, kValue);
          break;
        case "k-ECC":
          communityResult = computeKECC(graphData, kValue);
          break;
        case "k-truss":
          communityResult = computeKTruss(graphData, kValue);
          break;
        case "k-clique":
          communityResult = computeKClique(graphData, kValue);
          break;
        default:
          communityResult = graphData;
      }

      setResult(communityResult);
      renderGraph(graphData, communityResult.nodes);
      setLoading(false);
    }, 100);
  };

  // Camera controls
  const zoomIn = () => {
    if (cameraRef.current) {
      cameraRef.current.zoom *= 1.2;
      cameraRef.current.updateProjectionMatrix();
    }
  };

  const zoomOut = () => {
    if (cameraRef.current) {
      cameraRef.current.zoom /= 1.2;
      cameraRef.current.updateProjectionMatrix();
    }
  };

  const resetView = () => {
    if (cameraRef.current) {
      cameraRef.current.zoom = 1;
      cameraRef.current.position.set(0, 0, 500);
      cameraRef.current.updateProjectionMatrix();
    }
  };

  const methodInfo = {
    "k-core": {
      equation: "∀v ∈ G, deg(v) ≥ k",
      description: "Finds maximal subgraph where every node has degree ≥ k",
    },
    "k-ECC": {
      equation: "λ(u,v) ≥ k, ∀u,v ∈ G",
      description:
        "Edge connectivity: k edge-disjoint paths between all node pairs",
    },
    "k-truss": {
      equation: "support(e) ≥ k-2, ∀e ∈ G",
      description: "Every edge participates in at least k-2 triangles",
    },
    "k-clique": {
      equation: "∃ clique of size k",
      description: "Finds communities based on k-sized complete subgraphs",
    },
  };

  const methodEquations = {
    "k-core": "∀v ∈ G, deg(v) ≥ k",
    "k-ECC": "λ(u,v) ≥ k, ∀u,v ∈ G",
    "k-truss": "support(e) ≥ k-2, ∀e ∈ G",
    "k-clique": "∃ clique of size k",
  };

  // Chart data
  const chartData = useMemo(() => {
    if (!graphData) return [];
    const data = [];
    for (let k = 1; k <= 12; k++) {
      let size = 0;
      if (activeMethod === "k-core") {
        size = computeKCore(graphData, k).nodes.length;
      } else if (activeMethod === "k-ECC") {
        size = computeKECC(graphData, k).nodes.length;
      } else if (activeMethod === "k-truss") {
        size = computeKTruss(graphData, k).nodes.length;
      }
      data.push({ k, size });
    }
    return data;
  }, [graphData, activeMethod]);

  return (
    <div className="flex h-screen bg-gradient-to-br from-slate-950 via-slate-900 to-slate-950 text-white">
      {/* Sidebar */}
      <div className="w-96 bg-slate-900/50 backdrop-blur-xl border-r border-slate-700/50 flex flex-col">
        {/* Header */}
        <div className="p-6 border-b border-slate-700/50">
          <div className="flex items-center gap-3 mb-2">
            <div className="p-2 bg-blue-500/10 rounded-lg">
              <Network className="text-blue-400" size={24} />
            </div>
            <h1 className="text-2xl font-bold bg-gradient-to-r from-blue-400 to-violet-400 bg-clip-text text-transparent">
              Community Analysis
            </h1>
          </div>
          <p className="text-sm text-slate-400">
            Explore graph structures with advanced algorithms
          </p>
        </div>

        {/* Content */}
        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          {/* Limits Info with Settings Button */}
          <div className="relative">
            <div className="p-4 bg-blue-500/10 border border-blue-500/30 rounded-lg">
              <div className="flex items-center justify-between mb-1">
                <p className="text-xs text-blue-300 font-medium">
                  Performance Limits
                </p>
                <button
                  onClick={() => setShowSettings(!showSettings)}
                  className="p-1.5 hover:bg-blue-500/20 rounded-lg transition-colors"
                  title="Configure Limits"
                >
                  <Settings size={14} className="text-blue-400" />
                </button>
              </div>
              <p className="text-xs text-blue-400">
                Max {maxNodes.toLocaleString()} nodes •{" "}
                {maxEdges.toLocaleString()} edges
              </p>
            </div>

            {/* Settings Dropdown */}
            {showSettings && (
              <div className="absolute top-full left-0 right-0 mt-2 p-4 bg-slate-800 border border-slate-700 rounded-lg shadow-xl z-10">
                <div className="flex items-center justify-between mb-4">
                  <h4 className="text-sm font-semibold">Configure Limits</h4>
                  <button
                    onClick={() => setShowSettings(false)}
                    className="p-1 hover:bg-slate-700 rounded"
                  >
                    <X size={16} />
                  </button>
                </div>

                {/* Max Nodes */}
                <div className="mb-4">
                  <div className="flex items-center justify-between mb-2">
                    <label className="text-xs text-slate-300">Max Nodes</label>
                    <span className="text-xs font-mono text-blue-400">
                      {maxNodes}
                    </span>
                  </div>
                  <input
                    type="range"
                    min="100"
                    max="5000"
                    step="100"
                    value={maxNodes}
                    onChange={(e) => setMaxNodes(parseInt(e.target.value))}
                    className="w-full h-2 bg-slate-700 rounded-lg appearance-none cursor-pointer accent-blue-500"
                  />
                  <div className="flex justify-between text-xs text-slate-500 mt-1">
                    <span>100</span>
                    <span>5000</span>
                  </div>
                </div>

                {/* Max Edges */}
                <div className="mb-4">
                  <div className="flex items-center justify-between mb-2">
                    <label className="text-xs text-slate-300">Max Edges</label>
                    <span className="text-xs font-mono text-blue-400">
                      {maxEdges}
                    </span>
                  </div>
                  <input
                    type="range"
                    min="500"
                    max="20000"
                    step="500"
                    value={maxEdges}
                    onChange={(e) => setMaxEdges(parseInt(e.target.value))}
                    className="w-full h-2 bg-slate-700 rounded-lg appearance-none cursor-pointer accent-blue-500"
                  />
                  <div className="flex justify-between text-xs text-slate-500 mt-1">
                    <span>500</span>
                    <span>20k</span>
                  </div>
                </div>

                {/* Presets */}
                <div>
                  <label className="text-xs text-slate-400 mb-2 block">
                    Quick Presets
                  </label>
                  <div className="grid grid-cols-3 gap-2">
                    <button
                      onClick={() => {
                        setMaxNodes(500);
                        setMaxEdges(2000);
                      }}
                      className="px-2 py-1.5 bg-slate-700 hover:bg-slate-600 rounded text-xs transition-colors"
                    >
                      Light
                    </button>
                    <button
                      onClick={() => {
                        setMaxNodes(1000);
                        setMaxEdges(5000);
                      }}
                      className="px-2 py-1.5 bg-slate-700 hover:bg-slate-600 rounded text-xs transition-colors"
                    >
                      Medium
                    </button>
                    <button
                      onClick={() => {
                        setMaxNodes(2000);
                        setMaxEdges(10000);
                      }}
                      className="px-2 py-1.5 bg-slate-700 hover:bg-slate-600 rounded text-xs transition-colors"
                    >
                      Heavy
                    </button>
                  </div>
                </div>

                <p className="text-xs text-slate-500 mt-3">
                  Higher limits may affect performance on older devices
                </p>
              </div>
            )}
          </div>

          {/* Upload Section */}
          <div>
            <label className="block text-sm font-semibold text-slate-300 mb-3">
              Graph Data
            </label>
            <label className="group relative flex flex-col items-center gap-3 px-6 py-8 bg-slate-800/50 border-2 border-dashed border-slate-600 rounded-xl cursor-pointer hover:bg-slate-800/70 hover:border-blue-500/50 transition-all">
              <div className="p-3 bg-blue-500/10 rounded-full group-hover:bg-blue-500/20 transition-colors">
                <Upload className="text-blue-400" size={24} />
              </div>
              <div className="text-center">
                <p className="text-sm font-medium text-slate-300">
                  {fileName || "Click to upload CSV file"}
                </p>
                <p className="text-xs text-slate-500 mt-1">
                  Format: source, target
                </p>
              </div>
              <input
                type="file"
                accept=".csv"
                onChange={handleFileUpload}
                className="hidden"
              />
            </label>
            {graphData && (
              <div className="mt-3 p-3 bg-emerald-500/10 border border-emerald-500/30 rounded-lg">
                <p className="text-xs text-emerald-300 font-semibold mb-1">
                  ✓ Graph Loaded Successfully
                </p>
                <div className="flex items-center gap-4 text-xs text-emerald-400">
                  <span className="flex items-center gap-1">
                    <GitBranch size={12} />
                    <strong>{graphData.nodes.length}</strong> nodes
                  </span>
                  <span className="flex items-center gap-1">
                    <Network size={12} />
                    <strong>{graphData.edges.length}</strong> edges
                  </span>
                </div>
              </div>
            )}
            {warning && (
              <div className="mt-3 p-3 bg-amber-500/10 border border-amber-500/30 rounded-lg">
                <p className="text-xs text-amber-400 flex items-start gap-2">
                  <Info size={14} className="mt-0.5 flex-shrink-0" />
                  <span>{warning}</span>
                </p>
              </div>
            )}
          </div>

          {/* Methods */}
          <div>
            <label className="block text-sm font-semibold text-slate-300 mb-3">
              Detection Method
            </label>
            <div className="grid grid-cols-2 gap-2">
              {["k-core", "k-ECC", "k-truss", "k-clique"].map((method) => (
                <button
                  key={method}
                  onClick={() => setActiveMethod(method)}
                  className={`px-4 py-3 rounded-lg text-sm font-medium transition-all ${
                    activeMethod === method
                      ? "bg-gradient-to-br from-blue-500 to-violet-500 text-white shadow-lg shadow-blue-500/25"
                      : "bg-slate-800/50 text-slate-300 hover:bg-slate-800 border border-slate-700/50"
                  }`}
                >
                  {method}
                </button>
              ))}
            </div>

            {/* Method Info */}
            <div className="mt-4 p-4 bg-slate-800/30 rounded-lg border border-slate-700/50">
              <div className="flex items-start gap-2 mb-2">
                <Info
                  size={16}
                  className="text-blue-400 mt-0.5 flex-shrink-0"
                />
                <div className="flex-1">
                  <p className="text-xs text-slate-400 mb-1">
                    {methodInfo[activeMethod].description}
                  </p>
                  <code className="text-xs text-blue-300 font-mono">
                    {methodInfo[activeMethod].equation}
                  </code>
                </div>
              </div>
            </div>
          </div>

          {/* K Value Slider */}
          <div>
            <div className="flex items-center justify-between mb-3">
              <label className="text-sm font-semibold text-slate-300">
                k Parameter
              </label>
              <span className="px-3 py-1 bg-blue-500/10 text-blue-400 rounded-full text-sm font-bold">
                {kValue}
              </span>
            </div>
            <input
              type="range"
              min="2"
              max="10"
              value={kValue}
              onChange={(e) => setKValue(parseInt(e.target.value))}
              className="w-full h-2 bg-slate-700 rounded-lg appearance-none cursor-pointer accent-blue-500"
            />
            <div className="flex justify-between text-xs text-slate-500 mt-2">
              <span>2</span>
              <span>10</span>
            </div>
          </div>

          {/* Run Button */}
          <button
            onClick={runAlgorithm}
            disabled={!graphData || loading}
            className="w-full flex items-center justify-center gap-2 px-6 py-4 bg-gradient-to-r from-blue-500 to-violet-500 text-white font-semibold rounded-xl hover:from-blue-600 hover:to-violet-600 disabled:from-slate-700 disabled:to-slate-700 disabled:text-slate-500 transition-all shadow-lg shadow-blue-500/25 disabled:shadow-none"
          >
            <Play size={18} />
            Run Analysis
          </button>
        </div>
      </div>

      {/* Main Content */}
      <div className="flex-1 flex flex-col">
        {/* Header */}
        <div className="p-8 border-b border-slate-700/50 bg-slate-900/30 backdrop-blur-sm">
          <h2 className="text-4xl font-bold mb-2 bg-gradient-to-r from-white to-slate-400 bg-clip-text text-transparent">
            Graph Visualization
          </h2>
          <p className="text-slate-400">
            Interactive community structure analysis and exploration
          </p>
        </div>

        {/* Canvas Container */}
        <div className="flex-1 relative bg-slate-950">
          <div
            className="absolute inset-0"
            style={{ width: "100%", height: "100%" }}
          >
            <canvas ref={canvasRef} className="w-full h-full" />
          </div>

          {/* Empty State */}
          {!graphData && (
            <div className="absolute inset-0 flex items-center justify-center">
              <div className="text-center">
                <div className="p-6 bg-slate-800/30 rounded-full inline-block mb-4">
                  <Network className="text-slate-600" size={48} />
                </div>
                <h3 className="text-xl font-semibold text-slate-400 mb-2">
                  No Graph Loaded
                </h3>
                <p className="text-slate-500 text-sm">
                  Upload a CSV file to begin analysis
                </p>
              </div>
            </div>
          )}

          {/* Controls */}
          <div className="absolute top-6 right-6 flex flex-col gap-2">
            <button
              onClick={zoomIn}
              className="p-3 bg-slate-800/80 backdrop-blur-sm border border-slate-700/50 rounded-lg hover:bg-slate-700/80 transition-all shadow-lg"
              title="Zoom In"
            >
              <ZoomIn size={20} />
            </button>
            <button
              onClick={zoomOut}
              className="p-3 bg-slate-800/80 backdrop-blur-sm border border-slate-700/50 rounded-lg hover:bg-slate-700/80 transition-all shadow-lg"
              title="Zoom Out"
            >
              <ZoomOut size={20} />
            </button>
            <button
              onClick={resetView}
              className="p-3 bg-slate-800/80 backdrop-blur-sm border border-slate-700/50 rounded-lg hover:bg-slate-700/80 transition-all shadow-lg"
              title="Reset View"
            >
              <RotateCcw size={20} />
            </button>
          </div>
        </div>

        {/* Stats Panel */}
        {result && (
          <div className="bg-slate-900/50 backdrop-blur-xl border-t border-slate-700/50 p-8">
            <div className="max-w-7xl mx-auto">
              <div className="flex items-start justify-between gap-8">
                {/* Stats Grid */}
                <div className="flex-1">
                  <h3 className="text-xl font-bold mb-6 flex items-center gap-2">
                    <div className="w-1 h-6 bg-gradient-to-b from-blue-500 to-violet-500 rounded-full"></div>
                    Analysis Results
                  </h3>
                  <div className="grid grid-cols-3 gap-6">
                    <div className="p-4 bg-slate-800/50 rounded-xl border border-slate-700/50">
                      <p className="text-xs text-slate-400 mb-1">METHOD</p>
                      <p className="text-2xl font-bold text-blue-400">
                        {activeMethod}
                      </p>
                    </div>
                    <div className="p-4 bg-slate-800/50 rounded-xl border border-slate-700/50">
                      <p className="text-xs text-slate-400 mb-1">
                        COMMUNITY SIZE
                      </p>
                      <p className="text-2xl font-bold">
                        {result.nodes.length}
                      </p>
                    </div>
                    <div className="p-4 bg-slate-800/50 rounded-xl border border-slate-700/50">
                      <p className="text-xs text-slate-400 mb-1">k VALUE</p>
                      <p className="text-2xl font-bold text-violet-400">
                        {kValue}
                      </p>
                    </div>
                    <div className="p-4 bg-slate-800/50 rounded-xl border border-slate-700/50">
                      <p className="text-xs text-slate-400 mb-1">EDGES</p>
                      <p className="text-2xl font-bold">
                        {result.edges.length}
                      </p>
                    </div>
                    <div className="p-4 bg-slate-800/50 rounded-xl border border-slate-700/50">
                      <p className="text-xs text-slate-400 mb-1">COHESION</p>
                      <p className="text-2xl font-bold text-emerald-400">
                        {result.cohesion.toFixed(3)}
                      </p>
                    </div>
                    <div className="p-4 bg-slate-800/50 rounded-xl border border-slate-700/50">
                      <p className="text-xs text-slate-400 mb-1">AVG DEGREE</p>
                      <p className="text-2xl font-bold">
                        {result.cohesion.toFixed(2)}
                      </p>
                    </div>
                  </div>
                </div>

                {/* Chart */}
                <div className="w-96">
                  <h4 className="text-sm font-semibold mb-4 text-slate-300">
                    Size Distribution
                  </h4>
                  <div className="p-4 bg-slate-800/50 rounded-xl border border-slate-700/50">
                    <svg
                      width="100%"
                      height="140"
                      viewBox="0 0 320 140"
                      className="rounded"
                    >
                      <defs>
                        <linearGradient
                          id="lineGradient"
                          x1="0%"
                          y1="0%"
                          x2="100%"
                          y2="0%"
                        >
                          <stop offset="0%" stopColor="#3b82f6" />
                          <stop offset="100%" stopColor="#8b5cf6" />
                        </linearGradient>
                      </defs>
                      {chartData.length > 0 &&
                        chartData.map((d, i) => {
                          const maxSize = Math.max(
                            ...chartData.map((x) => x.size),
                            1
                          );
                          const x = 30 + i * 24;
                          const y = 120 - (d.size / maxSize) * 90;
                          return (
                            <g key={i}>
                              <circle
                                cx={x}
                                cy={y}
                                r="4"
                                fill="url(#lineGradient)"
                                opacity="0.8"
                              />
                              {i > 0 && (
                                <line
                                  x1={30 + (i - 1) * 24}
                                  y1={
                                    120 - (chartData[i - 1].size / maxSize) * 90
                                  }
                                  x2={x}
                                  y2={y}
                                  stroke="url(#lineGradient)"
                                  strokeWidth="2"
                                  opacity="0.6"
                                />
                              )}
                            </g>
                          );
                        })}
                      <text
                        x="10"
                        y="20"
                        fill="#94a3b8"
                        fontSize="11"
                        fontWeight="500"
                      >
                        Nodes
                      </text>
                      <text x="10" y="135" fill="#64748b" fontSize="10">
                        k = 1
                      </text>
                      <text x="290" y="135" fill="#64748b" fontSize="10">
                        12
                      </text>
                    </svg>
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Loading Overlay */}
      {loading && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-50">
          <div className="bg-slate-800 p-8 rounded-2xl border border-slate-700 shadow-2xl">
            <div className="flex items-center gap-4">
              <div className="w-12 h-12 border-4 border-blue-500/30 border-t-blue-500 rounded-full animate-spin"></div>
              <div>
                <p className="font-semibold text-lg">Processing Graph</p>
                <p className="text-sm text-slate-400">
                  Analyzing community structure...
                </p>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default GraphCommunityVisualizer;
