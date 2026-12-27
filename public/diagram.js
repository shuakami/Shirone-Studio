// No same-origin privileges, network, innerHTML or callbacks in the parent document.
window.addEventListener('message', async event => {
  const channel = event.ports[0]
  if (event.source !== parent || !channel || !Array.isArray(event.data)) return
  mermaid.initialize({
    startOnLoad: false, securityLevel: 'strict', suppressErrorRendering: true,
    maxTextSize: 20000, maxEdges: 300, htmlLabels: false, flowchart: {htmlLabels: false},
    theme: 'base', themeVariables: {
      primaryColor: '#e5ecff', primaryBorderColor: '#6781d1', primaryTextColor: '#23305a',
      lineColor: '#7a89ad', fontFamily: 'system-ui, sans-serif',
    },
  })
  for (const [index, source] of event.data.slice(0, 20).entries()) {
    try {
      if (typeof source !== 'string' || source.length > 20000 || /%%\s*\{|^\s*---/m.test(source)) {
        throw new Error('Only plain diagrams are supported')
      }
      const {svg} = await mermaid.render(`flow-${index}`, source)
      channel.postMessage({index, svg})
    } catch {
      channel.postMessage({index})
    }
  }
  channel.close()
}, {once: true})
