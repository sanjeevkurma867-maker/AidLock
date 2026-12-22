const find = selector => document.querySelector(selector);
function element(tag, text, style) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (style) node.className = style;
  return node;
}

function panel(row, index) {
  const article = element("article");
  const head = element("div", undefined, "line");
  head.append(element("h2", index ? "Dispute unresolved" : "Delivery confirmed"),
    element("span", "Block " + row.block));
  const amount = element("div", String(BigInt(row.values[0]) + BigInt(row.values[1])), "total");
  amount.append(element("span", " in escrow"));
  const bar = element("div", undefined, "bar");
  bar.setAttribute("aria-hidden", "true");
  const balances = element("dl");
  const tones = ["#3382b9", "#cb831a", "#08826d", "#7563b3"];
  ["Available", "Reserved", "NGO paid", "Refunded"].forEach((label, i) => {
    const term = element("dt", label);
    term.style.setProperty("--tone", tones[i]);
    balances.append(term, element("dd", row.values[i]));
    if (row.values[i] === "0") return;
    const part = element("span");
    part.style.background = tones[i];
    part.style.flexGrow = row.values[i];
    bar.append(part);
  });
  const trail = element("div", undefined, "line");
  const link = element("a", "Check receipt →");
  link.href = (index ? "./unresolved.html" : "./index.html") + "?block=" + row.block + "#verify";
  link.setAttribute("aria-label", "Check receipt for " + head.firstChild.textContent + " at block " + row.block);
  trail.append(element("strong", row.title), link);
  article.append(head, amount, bar, balances, trail);
  return article;
}

function present(timelines) {
  let step = 0;
  const select = next => {
    step = Math.max(0, Math.min(next, chapters.length - 1));
    const [label, title, story] = chapters[step];
    find("#title").textContent = title;
    find("#story").textContent = story;
    find("#position").textContent = (step + 1) + " / " + chapters.length + " · " + label;
    find(".pair").replaceChildren(...rowsAt(timelines, step).map(panel));
    find("#prev").disabled = step === 0;
    find("#next").textContent = step === chapters.length - 1 ? "Restart" : "Next →";
    Array.from(find("nav").children).forEach((button, i) => {
      button.classList.toggle("past", i < step);
      if (i === step) button.setAttribute("aria-current", "step");
      else button.removeAttribute("aria-current");
    });
    history.replaceState(null, "", "#step-" + (step + 1));
  };
  chapters.forEach(([label], i) => {
    const button = element("button", label);
    button.dataset.step = i + 1;
    button.setAttribute("aria-label", label);
    button.onclick = () => select(i);
    find("nav").append(button);
  });
  find("#prev").onclick = () => select(step - 1);
  find("#next").onclick = () => select((step + 1) % chapters.length);
  document.addEventListener("keydown", e => {
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
      e.preventDefault();
      select(step + (e.key === "ArrowRight" ? 1 : -1));
    }
  });
  const initial = /^#step-([1-7])$/.exec(location.hash);
  select(initial ? Number(initial[1]) - 1 : 0);
  find("#status").hidden = true;
  find("#content").hidden = false;
}
let ethers;
try {
  ethers = await import("./ethers.js");
  const pairs = JSON.parse(find("#runs").textContent);
  present(await compareCampaigns(pairs, verifyRun));
} catch (error) {
  find("#status").textContent = "Comparison unavailable. " + error.message;
}
