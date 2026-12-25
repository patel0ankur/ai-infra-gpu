/* EKS RAG Pipeline Guide — page enhancements (no dependencies).
   Reads page metadata from <script id="guide-meta"> written by docs/build.py. */
(function () {
  "use strict";

  var SVG = {
    info: '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/>',
    warn: '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4"/><path d="M12 17h.01"/>',
    danger: '<path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/><path d="M12 8v4"/><path d="M12 16h.01"/>',
    tip: '<path d="M15 14c.2-1 .7-1.7 1.5-2.5 1-.9 1.5-2.2 1.5-3.5A6 6 0 0 0 6 8c0 1 .2 2.2 1.5 3.5.7.7 1.3 1.5 1.5 2.5"/><path d="M9 18h6"/><path d="M10 22h4"/>',
    why: '<circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="2"/>',
    copy: '<rect width="14" height="14" x="8" y="8" rx="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>',
    check: '<path d="M20 6 9 17l-5-5"/>',
    panel: '<rect width="18" height="18" x="3" y="3" rx="2"/><path d="M9 3v18"/>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/><path d="M2 12h2"/><path d="M20 12h2"/><path d="m6.34 17.66-1.41 1.41"/><path d="m19.07 4.93-1.41 1.41"/>',
    moon: '<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/>',
    search: '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',
    up: '<path d="m5 12 7-7 7 7"/><path d="M12 19V5"/>',
    help: '<circle cx="12" cy="12" r="10"/><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"/><path d="M12 17h.01"/>',
    book: '<path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z"/><path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z"/>',
    network: '<rect x="16" y="16" width="6" height="6" rx="1"/><rect x="2" y="16" width="6" height="6" rx="1"/><rect x="9" y="2" width="6" height="6" rx="1"/><path d="M5 16v-3a1 1 0 0 1 1-1h12a1 1 0 0 1 1 1v3"/><path d="M12 12V8"/>',
    repeat: '<path d="m17 2 4 4-4 4"/><path d="M3 11v-1a4 4 0 0 1 4-4h14"/><path d="m7 22-4-4 4-4"/><path d="M21 13v1a4 4 0 0 1-4 4H3"/>',
    wrench: '<path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/>',
    trash: '<path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/>',
    next: '<circle cx="12" cy="12" r="10"/><path d="M8 12h8"/><path d="m12 16 4-4-4-4"/>',
    arrow: '<path d="M5 12h14"/><path d="m12 5 7 7-7 7"/>',
    clock: '<circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>',
    list: '<path d="M8 6h13"/><path d="M8 12h13"/><path d="M8 18h13"/><path d="M3 6h.01"/><path d="M3 12h.01"/><path d="M3 18h.01"/>',
    terminal: '<path d="m4 17 6-6-6-6"/><path d="M12 19h8"/>',
    file: '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/>',
    output: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5"/><path d="M12 15V3"/>',
    tree: '<path d="M20 10a1 1 0 0 0 1-1V6a1 1 0 0 0-1-1h-2.5a1 1 0 0 1-.8-.4l-.9-1.2A1 1 0 0 0 15 3h-2a1 1 0 0 0-1 1v5a1 1 0 0 0 1 1Z"/><path d="M20 21a1 1 0 0 0 1-1v-3a1 1 0 0 0-1-1h-2.9a1 1 0 0 1-.88-.55l-.42-.85a1 1 0 0 0-.92-.6H13a1 1 0 0 0-1 1v5a1 1 0 0 0 1 1Z"/><path d="M3 5a2 2 0 0 0 2 2h3"/><path d="M3 3v13a2 2 0 0 0 2 2h3"/>',
    expand: '<path d="M15 3h6v6"/><path d="M9 21H3v-6"/><path d="m21 3-7 7"/><path d="m3 21 7-7"/>',
    download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5"/><path d="M12 15V3"/>',
    x: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
    map: '<path d="M14.1 6.05 9.9 3.95a2 2 0 0 0-1.79 0L3.55 6.23A1 1 0 0 0 3 7.12v12.76a1 1 0 0 0 1.45.9l3.66-1.83a2 2 0 0 1 1.79 0l4.2 2.1a2 2 0 0 0 1.79 0l4.56-2.28a1 1 0 0 0 .55-.9V5.12a1 1 0 0 0-1.45-.9l-3.66 1.83a2 2 0 0 1-1.79 0Z"/><path d="M15 5.76v15"/><path d="M9 3.24v15"/>',
    dot: '<circle cx="12" cy="12" r="3"/>'
  };
  function icon(name, cls) { return '<svg class="icon ' + (cls || "") + '" viewBox="0 0 24 24" aria-hidden="true">' + (SVG[name] || SVG.dot) + "</svg>"; }
  function el(tag, cls, html) { var e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; }
  function $$(sel, root) { return [].slice.call((root || document).querySelectorAll(sel)); }
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); }
  function sectionIcon(t) {
    return /Trouble/.test(t) ? "wrench" : /Problem|Different/.test(t) ? "help" : /Serve a Model/.test(t) ? "book" : /Reach the Model/.test(t) ? "network" : /Concept/.test(t) ? "book" : /Architecture/.test(t) ? "network" :
      /Why/.test(t) ? "why" : /Next Time|Production/.test(t) ? "repeat" : /Clean/.test(t) ? "trash" : /Next/.test(t) ? "next" : /Glossary/.test(t) ? "list" : "dot";
  }
  function parseNum(t) { return t.replace(/\s+/g, " ").trim().match(/^(\d+)\.\s*(.*)$/); }
  var store = {
    get: function (k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set: function (k, v) { try { localStorage.setItem(k, v); } catch (e) { } }
  };

  /* Plain-language definitions, shown on hover/focus the first time a term appears on a page. */
  var GLOSSARY = {
      "RAG": "Retrieval-Augmented Generation: find relevant text in your documents first, then give it to the LLM with the question so it answers from that text.",
      "LLM": "Large language model: the model that writes the answer (here Qwen2.5 on vLLM).",
      "chunk": "A small piece of a document (a paragraph or two) that is embedded and searched on its own.",
      "chunking": "Cutting documents into chunks so search can return just the relevant part.",
      "overlap": "Text repeated at the end of one chunk and the start of the next, so a sentence cut at the boundary is still whole in one chunk.",
      "token": "The unit models read and count: roughly 3/4 of an English word.",
      "embedding": "A list of numbers that represents the meaning of a text. Similar meanings get similar numbers.",
      "anti-affinity": "A Kubernetes scheduling rule that keeps matching Pods apart, e.g. never two Qwen replicas on the same node (topologyKey kubernetes.io/hostname).",
    "service account": "A Kubernetes identity for Pods (e.g. rag/rag-api). With EKS Pod Identity, each service account is mapped to its own IAM role, so the Pod gets only that role's AWS permissions.",
    "embedder": "Short name in this guide for the embedding model server (bge-small-en-v1.5 on vLLM) that turns text into vectors.",
    "embedding model": "A model that turns text into an embedding. It doesn't write text; it only measures meaning.",
      "vector": "A list of numbers, e.g. [0.12, -0.80, 0.33, …]. An embedding is a vector.",
      "dimension": "How many numbers are in each vector (384 for bge-small). Every vector in one index must have the same dimension.",
      "vector index": "A store of vectors that can quickly find the ones closest to a given vector.",
      "vector database": "A managed service that stores vectors with metadata and searches them by similarity (here Amazon S3 Vectors).",
      "S3 Vectors": "Amazon S3 Vectors: a serverless vector store inside S3 (vector buckets and vector indexes), paid per GB stored and per query.",
      "cosine similarity": "A score for how close two vectors point in the same direction: 1 = same meaning, 0 = unrelated.",
      "cosine distance": "1 minus cosine similarity: 0 = same meaning, larger = less related. S3 Vectors returns this.",
      "query embedding": "The embedding of the user's question, made with the same embedding model as the chunks.",
      "semantic retrieval": "Finding chunks by meaning (nearest vectors), not by matching exact words.",
      "top-k": "The k closest chunks returned by a search (k = 3 here).",
      "context": "The retrieved chunks pasted into the prompt for the LLM to read.",
      "grounded answer": "An answer based only on the retrieved context, with its sources, that says so when the documents don't contain the answer.",
      "hallucination": "A confident answer the model made up, not supported by any source.",
      "metadata": "Extra fields stored with each vector, like the source file name, used for citations and filters.",
      "reranking": "A second, more precise model that re-orders the retrieved chunks before they go to the LLM.",
      "ingestion": "The pipeline that reads documents from where they live, chunks, enriches, embeds and stores them in the vector database.",
    "enrichment": "Adding metadata (title, section, IDs) to each chunk before storing it.",
    "reranker": "A model that reads the question and a chunk together and scores how relevant the chunk is; more accurate than vector search, used on a few candidates.",
    "EventBridge": "An AWS service that routes events (like 'a file was uploaded to S3') to targets, using rules that match only the events you want.",
    "SQS": "Amazon Simple Queue Service: a queue that keeps messages until a consumer processes and deletes them, so nothing is lost if the consumer is down.",
    "dead-letter queue": "A side queue that receives messages that failed several times, so one bad message can't block the main queue.",
    "idempotent": "Safe to repeat: doing it twice gives the same result as doing it once.",
    "reconcile": "Compare what should exist (files in S3) with what does exist (vectors in the index) and fix the difference.",
    "etag": "A fingerprint S3 gives every file version; it changes when the file's content changes.",
    "few-shot": "Putting a few worked examples (question and ideal answer) in the prompt, so the model copies the format.",
    "multi-hop": "A question whose answer needs facts from two or more passages combined, e.g. where Milo walks plus what is allowed there.",
    "query rewriting": "Having the LLM turn a question into better search queries before searching, e.g. one query per fact for a multi-hop question.",
    "iterative retrieval": "Running searches one after another, where each search uses what the previous one found (like the vet clinic's name).",
    "BM25": "A classic keyword-search score: a chunk scores higher when it contains the question's words, especially rare ones.",
    "Reciprocal Rank Fusion": "A way to merge ranked lists: each item scores 1/(60 + rank) in every list it appears in, and the scores are added.",
    "RRF": "Reciprocal Rank Fusion: merges ranked lists by adding 1/(60 + rank) from each list.",
    "cache": "A store of recent results, so a repeated request is answered instantly instead of being computed again.",
    "citation": "A numbered reference in the answer, like [1], pointing to the chunk and source file it came from.",
    "hybrid search": "Combining keyword search (exact words) with vector search (meaning).",
      "time-slicing": "Sharing one GPU between Pods by taking turns; no memory isolation.",
      "MPS": "NVIDIA Multi-Process Service: several processes run on one GPU at the same time, with limits on compute share.",
      "MIG": "Multi-Instance GPU: splits an A100/H100-class GPU into fully isolated smaller GPUs, each with its own memory and compute. Not available on the A10G.",
      "vLLM": "An open-source server that runs LLMs (and embedding models) on GPUs with an OpenAI-compatible API.",
      "Pod Identity": "EKS Pod Identity: gives a Kubernetes service account an IAM role, so a Pod can call AWS APIs without keys."
  };

  document.addEventListener("DOMContentLoaded", function () {
    var root = document.documentElement, body = document.body;
    var metaEl = document.getElementById("guide-meta");
    var META = metaEl ? JSON.parse(metaEl.textContent) : { current: 0, pages: [] };
    var PAGE = META.pages[META.current] || {};
    var toc = document.getElementById("TOC"), nav = document.getElementById("sitenav");

    /* ---- layout: main > .content, grouped into sections ---- */
    var main = el("main"), content = el("div", "content");
    main.id = "main"; main.tabIndex = -1; main.appendChild(content);
    $$(":scope > *", body).filter(function (n) { return n !== toc && n !== nav && n.nodeName !== "SCRIPT" && !n.classList.contains("skip"); })
      .forEach(function (n) { content.appendChild(n); });
    body.appendChild(main);

    var h1s = $$(":scope > h1", content);
    var SPm = META.sectionPart || {}, topics = h1s.filter(function (h) { return !parseNum(h.textContent); });
    h1s.forEach(function (h) {
      var sec = el("section", "doc"); h.before(sec);
      var n = h, nodes = [];
      while (n && !(n !== h && n.nodeName === "H1")) { nodes.push(n); n = n.nextSibling; }
      nodes.forEach(function (x) { sec.appendChild(x); });
      var m = parseNum(h.textContent), head = el("header", "sec-head"), k;
      if (m) { k = el("div", "step-kicker", '<span class="chip-n">' + m[1].padStart(2, "0") + "</span>Step " + m[1]); h.textContent = m[2]; }
      else {
        var part = SPm[h.id], same = topics.filter(function (t) { return SPm[t.id] === part; });   // number topics within their part
        var label = same.length > 1 ? (META.topicLabel || "Topic") + " " + (same.indexOf(h) + 1) + " of " + same.length : (part || PAGE.title || "");
        k = el("div", "step-kicker topic", '<span class="chip-n">' + icon(sectionIcon(h.textContent)) + "</span>" + esc(label));
      }
      h.before(head); head.appendChild(k); head.appendChild(h);
    });
    var sections = $$("section.doc", content);

    /* ---- heading anchors ---- */
    $$("section.doc h1[id], section.doc h2[id]", content).forEach(function (h) {
      var a = el("a", "anchor", "#"); a.href = "#" + h.id; a.setAttribute("aria-label", "Link to this section"); h.appendChild(a);
    });

    /* ---- page hero (non-overview pages) ---- */
    var tocItems = toc ? $$("a", toc).map(function (a) { return { href: a.getAttribute("href"), text: a.textContent }; }) : [];
    var words = (content.textContent || "").split(/\s+/).length, mins = Math.max(2, Math.round(words / 220));
    if (!content.querySelector(".hero")) {
      var steps = tocItems.map(function (t) {
        var m = parseNum(t.text);
        return '<a href="' + t.href + '"><span class="n">' + (m ? m[1] : icon(sectionIcon(t.text))) + "</span><span>" + esc(m ? m[2] : t.text) + "</span></a>";
      }).join("");
      var hero = el("header", "page-hero",
        '<div class="kicker">Part ' + String(META.current).padStart(2, "0") + '<span class="sep"></span><span class="grp">' + esc(PAGE.group || "") + "</span></div>" +
        '<h1 class="page-title">' + esc(PAGE.title || document.title) + "</h1>" +
        (PAGE.summary ? '<p class="lede">' + esc(PAGE.summary) + "</p>" : "") +
        '<div class="meta-row"><span>' + icon("clock") + "About " + mins + " min read</span>" +
        (PAGE.sub ? "<span>" + icon("list") + esc(PAGE.sub) + "</span>" : "") + "</div>" +
        (tocItems.length > 1 ? '<nav class="in-this" aria-label="In this part">' + steps + "</nav>" : ""));
      content.prepend(hero);
      if (PAGE.map && PAGE.map.length) hero.appendChild(miniMap(PAGE.map));
    }

    function miniMap(on) {
      var N = META.mapNodes || [];
      var flow = N.map(function (n, i) {
        return (i ? '<span class="mm-arrow" aria-hidden="true">→</span>' : "") +
          '<div class="mm-node' + (on.indexOf(n[0]) > -1 ? " on" : "") + '"><img src="assets/icons/' + n[3] + '" alt="" class="' + (n[4] || "") + '"><b>' + n[1] + "</b>" + n[2] + "</div>";
      }).join("");
      var box = el("div", "minimap");
      box.setAttribute("role", "img");
      box.setAttribute("aria-label", "Request path. Highlighted parts are covered on this page.");
      box.innerHTML = '<div class="minimap-head"><span><b>Where this part fits</b> in the request path</span><span class="key"><i></i>covered here</span></div>' +
        '<div class="mm-flow">' + flow + "</div>" +
        '<div class="mm-base' + (on.indexOf("cluster") > -1 ? " on" : "") + '">Foundation: VPC · EKS cluster · CPU + GPU node groups (CloudFormation)</div>';
      return box;
    }

    /* ---- overview roadmap ---- */
    var rm = document.getElementById("roadmap");
    if (rm) {
      rm.className = "roadmap";
      rm.innerHTML = META.pages.slice(1).map(function (p, i) {
        return '<li><a href="' + p.file + '"><span class="rn">' + String(i + 1).padStart(2, "0") + "</span>" +
          '<span class="rt"><b>' + esc(p.title) + "</b><span>" + esc(p.summary) + '</span></span><span class="rg">' + esc(p.group) + "</span></a></li>";
      }).join("");
    }

    /* ---- top bar ---- */
    var bar = el("div"); bar.id = "topbar";
    bar.innerHTML =
      '<button class="iconbtn" id="sidetoggle" aria-label="Toggle navigation" aria-controls="sitenav" title="Toggle navigation ( [ )">' + icon("panel") + "</button>" +
      '<a class="brand" href="' + esc(META.home || "index.html") + '"><img src="assets/icons/' + (META.brandIcon || (META.standalone ? "ec2.svg" : "eks.svg")) + '" alt="">' + esc(META.brand || "Guide") + "</a>" +
      '<div class="crumb" aria-hidden="true">/ <b>' + esc(PAGE.title || "") + "</b></div>" +
      '<div class="spacer"></div>' +
      '<button class="iconbtn" id="themetoggle" aria-label="Toggle light/dark theme"></button>' +
      '<div id="readbar"></div>';
    body.prepend(bar);

    /* ---- sidebar ---- */
    var search = el("div", "toc-search", icon("search") + '<input type="search" placeholder="Filter pages and steps" aria-label="Filter pages and steps"><kbd>/</kbd>');
    nav.prepend(search);
    var cur = nav.querySelector("li.current");
    if (toc) { var tul = toc.querySelector("ul"); if (tul && cur) { tul.className = "sections"; cur.appendChild(tul); } toc.remove(); }
    var links = cur ? $$("ul.sections a", cur) : [];
    links.forEach(function (a) {
      var m = parseNum(a.textContent), n = el("span", "n");
      if (m) { n.textContent = m[1]; a.textContent = m[2]; } else { n.innerHTML = icon(sectionIcon(a.textContent)); }
      a.prepend(n);
    });
    var pageItems = $$(".pages > li", nav);
    search.querySelector("input").addEventListener("input", function (e) {
      var q = e.target.value.toLowerCase();
      links.forEach(function (a) { a.parentElement.style.display = a.textContent.toLowerCase().indexOf(q) > -1 ? "" : "none"; });
      pageItems.forEach(function (li) { if (li === cur) return; li.style.display = li.querySelector("a").textContent.toLowerCase().indexOf(q) > -1 ? "" : "none"; });
    });

    /* ---- code blocks ---- */
    function copyText(t, onDone) {
      (navigator.clipboard ? navigator.clipboard.writeText(t) : Promise.reject()).catch(function () {
        var ta = el("textarea"); ta.value = t; body.appendChild(ta); ta.select(); document.execCommand("copy"); ta.remove();
      }).then(onDone);
    }

    /* Split a shell snippet into runnable commands. Keeps together: "\" continuations, trailing | && ||,
       open quotes, heredocs, and for/while/if blocks. Strips "# comments" from what is copied, because
       zsh (the macOS default) does not ignore them when pasted. */
    function scanLine(line, q) {
      var out = "", unq = "";
      for (var k = 0; k < line.length; k++) {
        var c = line[k];
        if (q === "'") { out += c; if (c === "'") q = null; continue; }
        if (q === '"') { out += c; if (c === "\\") { out += line[k + 1] || ""; k++; continue; } if (c === '"') q = null; continue; }
        if (c === "\\") { out += c + (line[k + 1] || ""); k++; unq += " "; continue; }
        if (c === "'" || c === '"') { q = c; out += c; unq += " "; continue; }
        if (c === "#" && (k === 0 || /[\s;&|()]/.test(line[k - 1]))) break;
        out += c; unq += c;
      }
      return { out: q ? out : out.replace(/\s+$/, ""), q: q, unq: unq };
    }
    function splitShell(lines) {
      var groups = [], i = 0;
      while (i < lines.length) {
        var raw = lines[i];
        if (!raw.trim()) { groups.push({ kind: "blank", from: i, to: i }); i++; continue; }
        var first = scanLine(raw, null);
        if (!first.out.trim() && !first.q) { groups.push({ kind: "note", from: i, to: i }); i++; continue; }
        var q = null, depth = 0, text = [], j = i;
        for (; j < lines.length; j++) {
          var s = scanLine(lines[j], q); q = s.q;
          if (s.out.trim() || q) text.push(s.out);
          s.unq.split(/[\s;&|()<>]+/).forEach(function (w) {
            if (/^(for|while|until|if|case)$/.test(w)) depth++;
            else if (/^(done|fi|esac)$/.test(w)) depth--;
          });
          var hd = !q && s.out.match(/<<-?\s*(['"]?)([A-Za-z_]\w*)\1/);
          if (hd) {
            while (++j < lines.length) { text.push(lines[j]); if (lines[j].trim() === hd[2]) break; }
          }
          var more = q || depth > 0 || /(\\|\||&&)$/.test(s.out);
          if (!more) break;
        }
        groups.push({ kind: "cmd", from: i, to: Math.min(j, lines.length - 1), text: text.join("\n") });
        i = j + 1;
      }
      return groups;
    }

    $$("pre", content).forEach(function (pre) {
      if (pre.closest(".codeblock")) return;
      var host = pre.parentElement.classList.contains("sourceCode") ? pre.parentElement : pre;
      var lang = (pre.className.match(/\b(bash|python|yaml|text|json|sh|dockerfile)\b/) || [])[1] || "text";
      var code = pre.querySelector("code") || pre, txt = code.innerText || code.textContent;
      var isShell = lang === "bash" || lang === "sh";
      var isDiagram = lang === "text" && /[├└│▶⇄↓→─]/.test(txt);
      var label = isShell ? [icon("terminal"), "Terminal · run this"] :
        lang === "text" ? (isDiagram ? [icon("tree"), "Diagram"] : [icon("output"), "Expected output"]) :
          [icon("file"), lang.toUpperCase()];
      var wrap = el("div", "codeblock" + (lang === "text" ? " out" : ""));
      var cb = el("div", "codebar", '<span class="lang">' + label[0] + label[1] + "</span>");
      var allText = function () { return code.innerText; }, btnLabel = "Copy";

      // per-command copy buttons (shell only)
      var lineSpans = $$(":scope > span", code);
      if (isShell && lineSpans.length) {
        var lines = lineSpans.map(function (s) { return s.textContent; });
        var groups = splitShell(lines), cmds = groups.filter(function (g) { return g.kind === "cmd"; });
        allText = function () { return cmds.map(function (g) { return g.text; }).join("\n"); };
        if (cmds.length > 1) {
          btnLabel = "Copy all";
          pre.classList.add("has-cmds");
          code.textContent = "";
          groups.forEach(function (g) {
            var box = el("span", "cmd " + g.kind);
            for (var n = g.from; n <= g.to; n++) { if (n > g.from) box.appendChild(document.createTextNode("\n")); box.appendChild(lineSpans[n]); }
            if (g.kind === "cmd") {
              var b = el("button", "cmd-copy", icon("copy")); b.type = "button";
              b.title = "Copy this command"; b.setAttribute("aria-label", "Copy this command: " + g.text.split("\n")[0].slice(0, 60));
              b.addEventListener("click", function () {
                copyText(g.text, function () {
                  b.classList.add("done"); b.innerHTML = icon("check");
                  setTimeout(function () { b.classList.remove("done"); b.innerHTML = icon("copy"); }, 1300);
                });
              });
              box.prepend(b);
            }
            code.appendChild(box);
          });
          cb.querySelector(".lang").insertAdjacentHTML("afterend", '<span class="cmd-hint">' + cmds.length + " commands · copy one at a time with " + icon("copy") + "</span>");
        }
      }

      var btn = el("button", "copy-btn", icon("copy") + "<span>" + btnLabel + "</span>"); btn.type = "button";
      btn.setAttribute("aria-label", btnLabel === "Copy all" ? "Copy all commands" : "Copy to clipboard");
      btn.addEventListener("click", function () {
        copyText(allText(), function () {
          btn.classList.add("done"); btn.innerHTML = icon("check") + "<span>Copied</span>";
          setTimeout(function () { btn.classList.remove("done"); btn.innerHTML = icon("copy") + "<span>" + btnLabel + "</span>"; }, 1500);
        });
      });
      cb.appendChild(btn); host.before(wrap); wrap.appendChild(cb); wrap.appendChild(host);
      var nLines = txt.replace(/\n$/, "").split("\n").length;
      if (nLines > 24) {
        wrap.classList.add("long", "collapsed");
        var ex = el("button", "expand-btn"); ex.type = "button";
        var setLbl = function () { var c = wrap.classList.contains("collapsed"); ex.textContent = c ? "Show all " + nLines + " lines" : "Show less"; ex.setAttribute("aria-expanded", String(!c)); };
        ex.addEventListener("click", function () { wrap.classList.toggle("collapsed"); setLbl(); });
        setLbl(); wrap.appendChild(ex);
      }
    });

    /* ---- callouts: visible label + icon ---- */
    var LABEL = { why: "Why this matters", warn: "Important", danger: "Security", tip: "Tip", info: "Note" };
    $$("blockquote", content).forEach(function (q) {
      var t = q.textContent.trim();
      var k = /^Why/.test(t) ? "why" : /^(Caution|Important)/.test(t) ? "warn" : /^(Security|Never)|root-equivalent/.test(t) ? "danger" : /^Tip/.test(t) ? "tip" : "info";
      q.classList.add(k);
      var p = q.querySelector(":scope > p"), s = p && p.firstElementChild, label = LABEL[k];
      if (s && s.nodeName === "STRONG" && p.firstChild === s) {
        var st = s.textContent.trim();
        if (/^(Why|Tip|Important|Caution|Note|Security):$/.test(st)) { s.remove(); if (p.firstChild && p.firstChild.nodeType === 3) p.firstChild.textContent = p.firstChild.textContent.replace(/^\s+/, "").replace(/^[a-z]/, function (c) { return c.toUpperCase(); }); }
        else if (p.textContent.trim() === st) { label = st; p.remove(); }
      }
      q.prepend(el("div", "callout-label", icon(k) + "<span>" + esc(label) + "</span>"));
    });

    /* ---- tables: scroll container ---- */
    $$("table", content).forEach(function (t) { var w = el("div", "table-wrap"); t.before(w); w.appendChild(t); });

    /* ---- architecture figure: full screen + download ---- */
    if (content.querySelector(".arch-figure")) body.classList.add("wide");
    $$(".arch-figure", content).forEach(function (fig) {
      var svg = fig.querySelector("svg"); if (!svg) return;
      var tb = el("div", "arch-toolbar",
        "<span>" + icon("map") + "</span><span>" + (fig.getAttribute("data-note") || "Official AWS, Kubernetes, Envoy and vLLM icons · follow the green numbers") + "</span><span class=\"spacer\"></span>" +
        '<button class="btn" type="button" data-act="full">' + icon("expand") + "Full screen</button>" +
        '<a class="btn" href="assets/architecture.svg" download="eks-gpu-llm-architecture.svg">' + icon("download") + "SVG</a>");
      fig.prepend(tb);
      tb.querySelector('[data-act="full"]').addEventListener("click", function () {
        var d = el("dialog", "arch-dialog");
        d.innerHTML = '<div class="arch-toolbar"><strong>Architecture</strong><span class="spacer"></span><button class="btn" type="button" autofocus>' + icon("x") + "Close</button></div>";
        var sc = el("div", "arch-scroll"); sc.appendChild(svg.cloneNode(true)); d.appendChild(sc);
        $$("[id]", sc).forEach(function (n) { n.removeAttribute("id"); });
        d.querySelector("button").addEventListener("click", function () { d.close(); });
        d.addEventListener("close", function () { d.remove(); });
        d.addEventListener("click", function (e) { if (e.target === d) d.close(); });
        body.appendChild(d); d.showModal();
      });
    });

    /* ---- glossary: first use per page gets a tooltip; full list renders into #glossary ---- */
    var GLOSS_PAGE = META.glossPage || "index.html", onGlossPage = PAGE.file === GLOSS_PAGE;
    function glossId(term) { return "g-" + term.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, ""); }
    function glossHref(term) { return (onGlossPage ? "" : GLOSS_PAGE) + "#" + glossId(term); }
    var terms = Object.keys(GLOSSARY).sort(function (a, b) { return b.length - a.length; });
    var re = new RegExp("(^|[^\\w-])(" + terms.map(function (t) { return t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); }).join("|") + ")(?![\\w-])", "g");
    var seen = {};
    /* manual placement: <span class="gloss">term</span> always gets the dotted tooltip there */
    $$("span.gloss", content).forEach(function (sp) {
      var term = Object.keys(GLOSSARY).filter(function (t) { return t.toLowerCase() === sp.textContent.trim().toLowerCase(); })[0];
      if (!term) return;
      seen[term.toLowerCase()] = 1;
      var ab = el(META.standalone ? "span" : "a", "term"); ab.innerHTML = sp.innerHTML;
      if (META.standalone) ab.tabIndex = 0; else ab.href = glossHref(term);
      ab.dataset.def = GLOSSARY[term]; ab.dataset.term = term; sp.replaceWith(ab);
    });
    var walker = document.createTreeWalker(content, NodeFilter.SHOW_TEXT, {
      acceptNode: function (n) {
        var p = n.parentElement;
        if (!p || p.closest("code,pre,a,h1,h2,h3,abbr,.term,svg,button,.page-hero,.minimap,.hero,.arch-figure,th,.callout-label,#glossary,.chip,.stat,.panel-head,.roadmap,.hops,.vdiag")) return NodeFilter.FILTER_REJECT;
        return /\S/.test(n.nodeValue) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
      }
    });
    var textNodes = []; while (walker.nextNode()) textNodes.push(walker.currentNode);
    textNodes.forEach(function (n) {
      var s = n.nodeValue, out = [], last = 0, m, hit = false; re.lastIndex = 0;
      while ((m = re.exec(s))) {
        var term = m[2], key = term.toLowerCase();
        if (seen[key]) continue;
        seen[key] = 1; hit = true;
        var start = m.index + m[1].length;
        out.push(document.createTextNode(s.slice(last, start)));
        var ab = el(META.standalone ? "span" : "a", "term"); ab.textContent = term; if (META.standalone) ab.tabIndex = 0; else ab.href = glossHref(term); ab.dataset.def = GLOSSARY[term]; ab.dataset.term = term;
        out.push(ab); last = start + term.length;
      }
      if (!hit) return;
      out.push(document.createTextNode(s.slice(last)));
      var frag = document.createDocumentFragment(); out.forEach(function (x) { frag.appendChild(x); }); n.replaceWith(frag);
    });
    var tip = el("div"); tip.id = "tip"; tip.setAttribute("role", "tooltip"); body.appendChild(tip);
    function showTip(a) {
      tip.innerHTML = "<b>" + esc(a.dataset.term || a.textContent) + "</b>" + esc(a.dataset.def || "") + (a.href ? '<small class="tip-more">Click for the glossary</small>' : "");
      var r = a.getBoundingClientRect(); tip.classList.add("show");
      var w = tip.offsetWidth, h = tip.offsetHeight, x = Math.min(Math.max(8, r.left + r.width / 2 - w / 2), innerWidth - w - 8);
      var y = r.top - h - 10; if (y < 70) y = r.bottom + 10;
      tip.style.left = x + "px"; tip.style.top = y + "px";
    }
    function hideTip() { tip.classList.remove("show"); }
    document.addEventListener("mouseover", function (e) { var a = e.target.closest && e.target.closest(".term[data-def]"); if (a) showTip(a); });
    document.addEventListener("mouseout", function (e) { if (e.target.closest && e.target.closest(".term[data-def]")) hideTip(); });
    document.addEventListener("focusin", function (e) { if (e.target.matches && e.target.matches(".term[data-def]")) showTip(e.target); });
    document.addEventListener("focusout", hideTip);
    addEventListener("scroll", hideTip, { passive: true });

    var gl = document.getElementById("glossary");
    if (gl) {
      var uniq = {}, list = Object.keys(GLOSSARY).filter(function (t) { var k = t.toLowerCase(); if (uniq[k]) return false; uniq[k] = 1; return true; })
        .sort(function (a, b) { return a.toLowerCase().localeCompare(b.toLowerCase()); });
      gl.innerHTML = '<input class="glossary-filter" type="search" placeholder="Filter terms…" aria-label="Filter glossary terms"><dl class="glossary">' +
        list.map(function (t) { return '<div id="' + glossId(t) + '"><dt>' + esc(/^[a-z -]+$/.test(t) && !/-gw$/.test(t) ? t.charAt(0).toUpperCase() + t.slice(1) : t) + "</dt><dd>" + esc(GLOSSARY[t]) + "</dd></div>"; }).join("") + "</dl>";
      var hashTarget = location.hash && document.getElementById(decodeURIComponent(location.hash.slice(1)));
      if (hashTarget && gl.contains(hashTarget)) setTimeout(function () { hashTarget.scrollIntoView({ block: "center" }); }, 0);
      gl.querySelector("input").addEventListener("input", function (e) {
        var q = e.target.value.toLowerCase();
        $$(".glossary > div", gl).forEach(function (d) { d.style.display = d.textContent.toLowerCase().indexOf(q) > -1 ? "" : "none"; });
      });
    }

    /* ---- pager: show the next/previous part's subtitle ---- */
    var pager = content.querySelector(".pager");
    if (pager) {
      $$(".pager-card", pager).forEach(function (a) {
        var p = META.pages.filter(function (x) { return x.file === a.getAttribute("href"); })[0];
        if (p) a.insertAdjacentHTML("beforeend", "<em>" + esc(p.sub) + "</em>");
      });
    }

    /* ---- right rail: h2s of the section in view ---- */
    var rail = el("aside"); rail.id = "ontoc"; rail.setAttribute("aria-label", "On this page"); body.appendChild(rail);
    var railFor = null;
    function buildRail(sec) {
      if (sec === railFor) return; railFor = sec;
      var hs = sec ? $$("h2[id]", sec) : [];
      rail.innerHTML = hs.length ? '<div class="toc-label">In this step</div>' +
        hs.map(function (h) { return '<a href="#' + h.id + '">' + esc(h.firstChild ? h.firstChild.textContent : h.textContent) + "</a>"; }).join("") : "";
    }

    /* ---- theme ---- */
    var tbtn = document.getElementById("themetoggle");
    function paintFrames() {   /* interactive figures: load the build that matches the theme */
      var d = root.getAttribute("data-theme") === "dark";
      $$("iframe[data-dark]").forEach(function (f) { var want = f.getAttribute(d ? "data-dark" : "data-light"); if (f.getAttribute("src") !== want) f.setAttribute("src", want); });
    }
    function paintTheme() { paintFrames(); var d = root.getAttribute("data-theme") === "dark"; tbtn.innerHTML = icon(d ? "sun" : "moon"); tbtn.setAttribute("aria-label", d ? "Switch to light theme" : "Switch to dark theme"); tbtn.title = tbtn.getAttribute("aria-label"); }
    tbtn.addEventListener("click", function () {
      var n = root.getAttribute("data-theme") === "dark" ? "light" : "dark";
      root.setAttribute("data-theme", n); store.set("rag-guide-theme", n); paintTheme();
    });
    paintTheme();

    /* ---- collapsible sidebar ---- */
    var KEY = "rag-guide-sidebar", mq = matchMedia("(max-width:1024px)");
    var scrim = el("div"); scrim.id = "scrim"; body.appendChild(scrim);
    var sbtn = document.getElementById("sidetoggle");
    function setCollapsed(c) { body.classList.toggle("collapsed", c); sbtn.setAttribute("aria-expanded", String(!c)); if (!mq.matches) store.set(KEY, c ? "1" : "0"); }
    setCollapsed(mq.matches || store.get(KEY) === "1");
    sbtn.addEventListener("click", function () { setCollapsed(!body.classList.contains("collapsed")); });
    scrim.addEventListener("click", function () { setCollapsed(true); });
    nav.addEventListener("click", function (e) { if (e.target.closest("a") && mq.matches) setCollapsed(true); });
    addEventListener("keydown", function (e) {
      var typing = /INPUT|TEXTAREA/.test(document.activeElement.tagName);
      if (e.key === "[" && !typing) setCollapsed(!body.classList.contains("collapsed"));
      if (e.key === "/" && !typing) { e.preventDefault(); setCollapsed(false); search.querySelector("input").focus(); }
      if (e.key === "Escape") hideTip();
    });

    /* ---- back to top, scrollspy, reading progress ---- */
    var top = el("button", "iconbtn", icon("up")); top.id = "totop"; top.setAttribute("aria-label", "Back to top");
    top.addEventListener("click", function () { scrollTo({ top: 0 }); }); body.appendChild(top);
    var heads = links.map(function (a) { return document.getElementById(decodeURIComponent(a.getAttribute("href").slice(1))); });
    var readbar = document.getElementById("readbar"), offset = 130, ticking = false;
    function onScroll() {
      ticking = false;
      var h = document.documentElement, y = h.scrollTop;
      readbar.style.width = (100 * y / Math.max(1, h.scrollHeight - h.clientHeight)) + "%";
      top.classList.toggle("show", y > 800);
      var i = -1; heads.forEach(function (x, j) { if (x && x.getBoundingClientRect().top < offset) i = j; });
      links.forEach(function (l) { l.classList.remove("active"); l.removeAttribute("aria-current"); });
      if (i >= 0) { links[i].classList.add("active"); links[i].setAttribute("aria-current", "location"); }
      buildRail(i >= 0 && heads[i] ? heads[i].closest("section.doc") : sections[0]);
      var ra = $$("a", rail), k = -1;
      ra.forEach(function (a, j) { var t = document.getElementById(a.getAttribute("href").slice(1)); if (t && t.getBoundingClientRect().top < offset) k = j; });
      ra.forEach(function (a, j) { a.classList.toggle("active", j === k); });
    }
    addEventListener("scroll", function () { if (!ticking) { ticking = true; requestAnimationFrame(onScroll); } }, { passive: true });
    onScroll();
  });
})();
