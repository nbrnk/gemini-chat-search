let lastKeyword = "";
let isSearching = false;

// Capture search keyword from inputs
document.addEventListener("input", (e) => {
  const target = e.target;
  if (target.tagName === "INPUT" || target.tagName === "TEXTAREA") {
    const val = target.value.trim();
    if (val.length >= 2 && val.length <= 100) {
      lastKeyword = val;
      chrome.storage.local.set({ lastKeyword });
    }
  }
});

chrome.storage.local.get(["lastKeyword"], (result) => {
  if (result.lastKeyword) {
    lastKeyword = result.lastKeyword;
  }
});

function escapeRegExp(string) {
  return string.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function clearHighlights() {
  const highlights = document.querySelectorAll('.gemini-search-highlight');
  highlights.forEach(el => {
    const parent = el.parentNode;
    if (parent) {
      parent.replaceChild(document.createTextNode(el.textContent), el);
      parent.normalize();
    }
  });
}

function showLoader() {
  removeLoader();
  const loader = document.createElement('div');
  loader.id = 'gemini-search-loader';
  loader.className = 'gemini-search-loader';
  loader.innerHTML = `
    <div class="gemini-spinner"></div>
    <span>全履歴を読み込み中...</span>
  `;
  document.body.appendChild(loader);
}

function removeLoader() {
  const loader = document.getElementById('gemini-search-loader');
  if (loader) loader.remove();
}

function removePanel() {
  const panel = document.getElementById('gemini-search-panel');
  if (panel) panel.remove();
}

// Auto-fetch all history by scrolling to the top until no more content loads
async function fetchAllHistory() {
  return new Promise((resolve) => {
    let lastHeight = document.body.scrollHeight;
    let unchangedCount = 0;
    
    // Some Gemini UI versions scroll a specific container, not window.
    // Try to find the scrollable container.
    const getScrollContainer = () => {
      // Find elements with overflow-y auto/scroll
      const elements = document.querySelectorAll('*');
      for (const el of elements) {
        const style = window.getComputedStyle(el);
        if ((style.overflowY === 'auto' || style.overflowY === 'scroll') && el.scrollHeight > el.clientHeight) {
          // Heuristic: pick the one taking up most of the screen
          if (el.clientHeight > window.innerHeight * 0.5) return el;
        }
      }
      return window;
    };

    const container = getScrollContainer();
    const isWindow = container === window;

    const interval = setInterval(() => {
      if (isWindow) {
        window.scrollTo(0, 0);
      } else {
        container.scrollTop = 0;
      }
      
      const currentHeight = isWindow ? document.body.scrollHeight : container.scrollHeight;
      if (currentHeight === lastHeight) {
        unchangedCount++;
        // If height doesn't change for ~1.5 seconds (5 * 300ms), we assume it's fully loaded
        if (unchangedCount >= 5) {
          clearInterval(interval);
          resolve();
        }
      } else {
        lastHeight = currentHeight;
        unchangedCount = 0;
      }
    }, 300);
  });
}

async function performSearchAndDisplay() {
  if (!lastKeyword || lastKeyword.length < 2) return;
  if (isSearching) return;
  
  isSearching = true;
  clearHighlights();
  removePanel();
  showLoader();

  // 1. Fetch all history
  await fetchAllHistory();
  
  removeLoader();

  // 2. Find matches
  const treeWalker = document.createTreeWalker(
    document.body,
    NodeFilter.SHOW_TEXT,
    {
      acceptNode: function(node) {
        const parentTag = node.parentNode.tagName;
        if (parentTag === 'SCRIPT' || parentTag === 'STYLE' || parentTag === 'NOSCRIPT') {
          return NodeFilter.FILTER_REJECT;
        }
        if (node.parentNode.closest('#gemini-search-panel')) {
          return NodeFilter.FILTER_REJECT; // Skip the search panel itself
        }
        if (node.nodeValue.toLowerCase().includes(lastKeyword.toLowerCase())) {
          return NodeFilter.FILTER_ACCEPT;
        }
        return NodeFilter.FILTER_SKIP;
      }
    },
    false
  );

  const matchedNodes = [];
  let currentNode = treeWalker.nextNode();
  while (currentNode) {
    if (!currentNode.parentNode.isContentEditable) {
      matchedNodes.push(currentNode);
    }
    currentNode = treeWalker.nextNode();
  }

  // 3. Render Panel
  renderPanel(matchedNodes);
  isSearching = false;
}

function renderPanel(matchedNodes) {
  const panel = document.createElement('div');
  panel.id = 'gemini-search-panel';
  panel.className = 'gemini-search-panel';
  
  const header = document.createElement('div');
  header.className = 'gemini-search-panel-header';
  header.innerHTML = `
    <span>Search Results (${matchedNodes.length})</span>
    <button class="gemini-search-panel-close">
      <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>
    </button>
  `;
  header.querySelector('.gemini-search-panel-close').onclick = removePanel;
  
  const body = document.createElement('div');
  body.className = 'gemini-search-panel-body';
  
  if (matchedNodes.length === 0) {
    body.innerHTML = '<div class="gemini-search-empty">No matches found in this chat.</div>';
  } else {
    // Process matches
    const regex = new RegExp(`(${escapeRegExp(lastKeyword)})`, 'gi');
    
    matchedNodes.forEach((node, index) => {
      // Create snippet
      const fullText = node.nodeValue;
      const matchIndex = fullText.toLowerCase().indexOf(lastKeyword.toLowerCase());
      
      let snippetStart = Math.max(0, matchIndex - 30);
      let snippetEnd = Math.min(fullText.length, matchIndex + lastKeyword.length + 30);
      
      let snippet = fullText.substring(snippetStart, snippetEnd);
      if (snippetStart > 0) snippet = "..." + snippet;
      if (snippetEnd < fullText.length) snippet = snippet + "...";
      
      // Highlight keyword in snippet
      const highlightedSnippet = snippet.replace(regex, '<span class="gemini-search-result-keyword">$1</span>');
      
      const item = document.createElement('div');
      item.className = 'gemini-search-result-item';
      item.innerHTML = highlightedSnippet;
      
      item.onclick = () => jumpToNode(node, regex);
      
      body.appendChild(item);
    });
  }
  
  panel.appendChild(header);
  panel.appendChild(body);
  document.body.appendChild(panel);
}

function jumpToNode(node, regex) {
  clearHighlights();
  
  // Need to make sure the node is still valid in DOM
  if (!document.body.contains(node)) {
    alert("This element was removed from the page. Please search again.");
    return;
  }

  const fragment = document.createDocumentFragment();
  const text = node.nodeValue;
  
  let lastIndex = 0;
  let match;
  regex.lastIndex = 0;
  
  while ((match = regex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      fragment.appendChild(document.createTextNode(text.substring(lastIndex, match.index)));
    }
    
    const span = document.createElement('span');
    span.className = 'gemini-search-highlight';
    span.textContent = match[0];
    fragment.appendChild(span);
    
    lastIndex = regex.lastIndex;
  }
  
  if (lastIndex < text.length) {
    fragment.appendChild(document.createTextNode(text.substring(lastIndex)));
  }
  
  const parent = node.parentNode;
  parent.replaceChild(fragment, node);

  setTimeout(() => {
    const highlight = document.querySelector('.gemini-search-highlight');
    if (highlight) {
      highlight.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, 100);
}

// Observe URL changes
let lastUrl = location.href;
const observer = new MutationObserver(() => {
  const url = location.href;
  if (url !== lastUrl) {
    lastUrl = url;
    removePanel();
    clearHighlights();
    // Start search automatically on navigation
    setTimeout(performSearchAndDisplay, 1500); 
  }
});
observer.observe(document, { subtree: true, childList: true });

function createFloatingButton() {
  const btn = document.createElement('button');
  btn.className = 'gemini-search-jump-btn';
  btn.title = "Search full history";
  btn.innerHTML = `
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24">
      <path d="M15.5 14h-.79l-.28-.27C15.41 12.59 16 11.11 16 9.5 16 5.91 13.09 3 9.5 3S3 5.91 3 9.5 5.91 16 9.5 16c1.61 0 3.09-.59 4.23-1.57l.27.28v.79l5 4.99L20.49 19l-4.99-5zm-6 0C7.01 14 5 11.99 5 9.5S7.01 5 9.5 5 14 7.01 14 9.5 11.99 14 9.5 14z"/>
    </svg>
    List Matches
  `;
  
  btn.addEventListener('click', () => {
    let kw = prompt("Enter keyword to search in FULL history:", lastKeyword);
    if (kw) {
      lastKeyword = kw;
      chrome.storage.local.set({ lastKeyword });
      performSearchAndDisplay();
    }
  });
  
  document.body.appendChild(btn);
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', createFloatingButton);
} else {
  createFloatingButton();
}
