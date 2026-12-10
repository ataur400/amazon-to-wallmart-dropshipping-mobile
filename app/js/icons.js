/* Glossy 3D icon set. Usage in HTML: <i class="gi" data-i="cart" data-c="orange"></i>
   Optional: data-s="sm|md|lg|xl" for size, data-a="float|spin|pulse|swing" for idle animation. */
(function (g) {
  'use strict';
  const C = 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z';
  const P = {
    cart: 'M3 4h2l2.4 11.2a2 2 0 0 0 2 1.6h7.7a2 2 0 0 0 2-1.6L21 8H6.2M10 20.5h.01M17 20.5h.01',
    store: 'M3 9l1.5-5h15L21 9M4 9v11h16V9M3 9h18M9 20v-6h6v6',
    warehouse: 'M3 21V8l9-5 9 5v13M7 21v-8h10v8M7 17h10',
    dollar: 'M12 2v20M17 6.5C17 4.6 14.8 3.5 12 3.5S7 4.6 7 6.7c0 4.8 10 2.6 10 7.6 0 2.1-2.2 3.2-5 3.2s-5-1.2-5-3.1',
    percent: 'M19 5L5 19M6.5 9a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5zM17.5 20a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z',
    weight: 'M8.5 8a3.5 3.5 0 1 1 7 0M5 9h14l-1.5 11h-11z',
    box: 'M21 8l-9-5-9 5v8l9 5 9-5V8zM3 8l9 5 9-5M12 13v8',
    truck: 'M2 6h12v10H2zM14 9h4l3.5 3.5V16H14M6.5 19a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3zM17.5 19a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3z',
    star: 'M12 3l2.8 5.7 6.2.9-4.5 4.4 1.1 6.2L12 17.3 6.4 20.2l1.1-6.2L3 9.6l6.2-.9z',
    users: 'M16 20v-1.5a3.5 3.5 0 0 0-3.5-3.5h-5A3.5 3.5 0 0 0 4 18.5V20M10 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7M20 20v-1.5a3.5 3.5 0 0 0-2.5-3.3M15.5 4.2a3.5 3.5 0 0 1 0 6.6',
    shield: 'M12 3l8 3v6c0 4.5-3.4 8.2-8 9-4.6-.8-8-4.5-8-9V6l8-3zM8.5 12l2.5 2.5 4.5-5',
    search: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM21 21l-5-5',
    bolt: 'M13 2L4 14h7l-1 8 9-12h-7l1-8z',
    layers: 'M12 3l9 5-9 5-9-5 9-5zM3 12.5l9 5 9-5M3 16.5l9 5 9-5',
    clock: C + 'M12 7v5l3 2',
    chart: 'M4 20V11M10 20V5M16 20v-7M21 20H3',
    trend: 'M3 17l6-6 4 4 8-8M15 7h6v6',
    target: C + 'M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM12 12h.01',
    filter: 'M4 4h16l-6 8v6l-4 2v-8L4 4z',
    image: 'M4 4h16v16H4zM8.5 10a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3M20 15l-5-5L5 20',
    check: 'M5 12.5l4.5 4.5L19 7',
    gear: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z',
    download: 'M12 3v12M7 10l5 5 5-5M4 21h16',
    upload: 'M12 16V4M7 9l5-5 5 5M4 21h16',
    refresh: 'M20 11A8 8 0 0 0 5.3 6.3L3 9M3 3v6h6M4 13a8 8 0 0 0 14.7 4.7L21 15M21 21v-6h-6',
    play: 'M7 4.5l12 7.5-12 7.5z',
    pause: 'M7 4h3v16H7zM14 4h3v16h-3z',
    stop: 'M6 6h12v12H6z',
    trash: 'M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3',
    calc: 'M6 3h12v18H6zM9 7h6M9 12h.01M12 12h.01M15 12h.01M9 16h.01M12 16h.01M15 16h.01',
    sparkles: 'M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8zM19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z',
    rocket: 'M5 15c-1.5 1.3-2 5-2 5s3.7-.5 5-2c.7-.8.7-2.1 0-3-.9-.7-2.2-.7-3 0zM12 15l-3-3a22 22 0 0 1 2-4A12.9 12.9 0 0 1 22 2c0 2.7-.8 7.5-6 11a22 22 0 0 1-4 2zM9 12H4s.6-3 2-4c1.6-1.1 5 0 5 0M12 15v5s3-.6 4-2c1.1-1.6 0-5 0-5',
    eye: 'M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z',
    link: 'M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1',
    info: C + 'M12 16v-4M12 8h.01',
    receipt: 'M5 3h14v18l-3-2-2 2-2-2-2 2-2-2-3 2V3zM9 8h6M9 12h6M9 16h3',
    ruler: 'M3 17L17 3l4 4L7 21zM7 13l2 2M10 10l2 2M13 7l2 2',
    hash: 'M5 9h14M5 15h14M10 3L8 21M16 3l-2 18',
    crown: 'M3 18h18M4 18L3 7l5 4 4-7 4 7 5-4-1 11',
    flame: 'M12 22c4 0 7-2.7 7-7 0-5-5-7-5-12-3 2-5 5.5-5 8-1-1-2-2-2-3-1.5 2-2 4-2 7 0 4.3 3 7 7 7z',
    tag: 'M3 12V3h9l9 9-9 9-9-9zM7.5 7.5h.01',
    grid: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z',
    bookmark: 'M6 3h12v18l-6-4-6 4z',
    list: 'M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01',
    type: 'M4 7V4h16v3M9 20h6M12 4v16',
    globe: C + 'M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18',
    ban: C + 'M5.6 5.6l12.8 12.8',
    calendar: 'M3 5h18v16H3zM8 2v5M16 2v5M3 10h18',
    coins: 'M9 14c3.3 0 6-1.3 6-3s-2.7-3-6-3-6 1.3-6 3 2.7 3 6 3zM3 11v4c0 1.7 2.7 3 6 3s6-1.3 6-3v-4M9 8c0-1.7 2.7-3 6-3s6 1.3 6 3-2.7 3-6 3M21 8v7c0 1.5-2.2 2.8-5 3',
    x: 'M6 6l12 12M18 6L6 18',
    arrow: 'M5 12h14M13 6l6 6-6 6',
    heart: 'M12 20s-8-4.6-8-10.2A4.6 4.6 0 0 1 12 7a4.6 4.6 0 0 1 8 2.8C20 15.4 12 20 12 20z',
    gift: 'M3 8h18v4H3zM5 12v9h14v-9M12 8v13M12 8S10.5 3 8 3a2.5 2.5 0 0 0 0 5M12 8s1.5-5 4-5a2.5 2.5 0 0 1 0 5',
    pet: 'M7 11a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM17 11a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM10 7a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM14 7a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM12 12c-3 0-5.5 3.5-5.5 6 0 2 2 2.5 5.5 1.5 3.5 1 5.5.5 5.5-1.5 0-2.5-2.5-6-5.5-6z',
    pill: 'M10.5 20.5a5 5 0 0 1-7-7l10-10a5 5 0 0 1 7 7zM8.5 8.5l7 7',
    baby: 'M12 4a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM6 21v-4a6 6 0 0 1 12 0v4M9 14h6',
    coffee: 'M4 8h13v6a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5V8zM17 9h1.5a2.5 2.5 0 0 1 0 5H17M8 2v3M12 2v3',
    candy: 'M8 8l8 8M7.5 16.5a6 6 0 0 0 9-9 6 6 0 0 0-9 9zM5 19l-2 2M3 17v4h4M19 5l2-2M21 7V3h-4',
    soap: 'M6 10h12v11H6zM9 10V6h6v4M12 6V3M15 3h-3',
    utensils: 'M7 3v7a2 2 0 0 0 4 0V3M9 12v9M17 3c-2 0-3 2.5-3 6h3v12',
    pen: 'M4 20l4-1 11-11-3-3L5 16l-1 4zM14 6l3 3',
    party: 'M4 20L9 6l9 9-14 5zM14 4l1 2M19 3l-1 3M20 9l-2 1',
    leaf: 'M4 20c8 0 15-5 16-16C9 5 4 10 4 20zM4 20l9-9',
    wave: 'M2 12c2-3 4-3 6 0s4 3 6 0 4-3 6 0',
    medal: 'M8 3l2 5M16 3l-2 5M12 22a6 6 0 1 0 0-12 6 6 0 0 0 0 12zM12 13.5l1 2 2 .3-1.5 1.4.4 2-1.9-1-1.9 1 .4-2L9 15.8l2-.3z',
    whatsapp: 'M3.5 20.5l1.3-4.2A8.5 8.5 0 1 1 8 19.3zM9 8.5c0 3.5 3 6.5 6.5 6.5l1.2-1.6-2-1-1 1c-1.2-.5-2.1-1.4-2.6-2.6l1-1-1-2z',
    wallet: 'M3 6h15a3 3 0 0 1 3 3v9a2 2 0 0 1-2 2H3zM3 6l13-3v3M16 13h.01'
  };

  const COLORS = ['orange', 'blue', 'green', 'purple', 'pink', 'teal', 'red', 'gold', 'indigo', 'cyan', 'slate', 'lime'];

  function svg(name) {
    const d = P[name] || P.sparkles;
    const fill = name === 'play' || name === 'stop' || name === 'pause' || name === 'star' ? ' class="f"' : '';
    return `<svg viewBox="0 0 24 24" aria-hidden="true"${fill}><path d="${d}"/></svg>`;
  }

  function el(name, color, size, anim) {
    return `<i class="gi c-${color || 'blue'} ${size ? 'gi-' + size : ''} ${anim ? 'a-' + anim : ''}">${svg(name)}</i>`;
  }

  function hydrate(root) {
    (root || document).querySelectorAll('i.gi[data-i]').forEach((n) => {
      const c = n.dataset.c || 'blue';
      n.classList.add('c-' + c);
      if (n.dataset.s) n.classList.add('gi-' + n.dataset.s);
      if (n.dataset.a) n.classList.add('a-' + n.dataset.a);
      n.innerHTML = svg(n.dataset.i);
      n.removeAttribute('data-i');
    });
  }

  g.SWF = g.SWF || {};
  g.SWF.Icons = { svg, el, hydrate, names: Object.keys(P), COLORS };
})(typeof window !== 'undefined' ? window : globalThis);
