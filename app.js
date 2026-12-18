(() => {
  'use strict';

  const state = {
    products: [],
    filteredProducts: [],
    events: [],
    activeCategory: 'All',
    searchQuery: '',
    renderBatchSize: 9, // 3x3 chunked rendering for zero-lag scroll
    renderedCount: 0,
    currentEventIdx: 0,
    eventTimer: null,
    activeProduct: null
  };

  // DOM References
  const dom = {
    searchInput: document.getElementById('search-input'),
    clearSearchBtn: document.getElementById('clear-search-btn'),
    categoryBar: document.getElementById('category-bar'),
    eventsSection: document.getElementById('events-section'),
    eventsTrack: document.getElementById('events-track'),
    eventsDots: document.getElementById('events-dots'),
    productsGrid: document.getElementById('products-grid'),
    emptyState: document.getElementById('empty-state'),
    sentinel: document.getElementById('load-more-sentinel'),

    detailView: document.getElementById('product-detail-view'),
    detailTopTitle: document.getElementById('detail-topbar-title'),
    detailScrollArea: document.getElementById('detail-scroll-area'),
    backBtn: document.getElementById('back-btn'),
    shareBtn: document.getElementById('share-btn'),
    detailGallery: document.getElementById('detail-gallery'),
    detailThumbs: document.getElementById('detail-thumbs'),
    detailBadge: document.getElementById('detail-badge'),
    detailStock: document.getElementById('detail-stock'),
    detailName: document.getElementById('detail-name'),
    detailPrice: document.getElementById('detail-price'),
    detailInstaLink: document.getElementById('detail-insta-link'),
    detailDescription: document.getElementById('detail-description'),
    detailVideosSection: document.getElementById('detail-videos-section'),
    detailVideosList: document.getElementById('detail-videos-list'),
    detailSpecsSection: document.getElementById('detail-specs-section'),
    detailSpecsList: document.getElementById('detail-specs-list'),
    detailHtmlModules: document.getElementById('detail-html-modules'),
    similarSection: document.getElementById('similar-section'),
    similarGrid: document.getElementById('similar-grid'),

    lightbox: document.getElementById('lightbox'),
    lightboxImg: document.getElementById('lightbox-img'),
    lightboxClose: document.getElementById('lightbox-close'),
    toast: document.getElementById('toast')
  };

  // Case-insensitive DB column accessor
  const col = (row, key) => {
    if (!row) return undefined;
    if (row[key] !== undefined) return row[key];
    const lower = key.toLowerCase();
    if (row[lower] !== undefined) return row[lower];
    const upper = key.toUpperCase();
    return row[upper];
  };

  const safeParseJSON = (val) => {
    if (!val) return {};
    if (typeof val === 'object') return val;
    if (typeof val === 'string') {
      const trimmed = val.trim();
      if (!trimmed) return {};
      try {
        return JSON.parse(trimmed);
      } catch {
        return { html: val };
      }
    }
    return {};
  };

  // Safe HTML sanitizer (strips scripts, frames, and inline JS handlers)
  const sanitizeHTML = (rawHtml) => {
    const tpl = document.createElement('template');
    tpl.innerHTML = String(rawHtml || '');
    tpl.content.querySelectorAll('script, iframe, object, embed').forEach((el) => el.remove());
    tpl.content.querySelectorAll('*').forEach((el) => {
      [...el.attributes].forEach((attr) => {
        if (
          attr.name.toLowerCase().startsWith('on') ||
          (attr.name === 'href' && attr.value.trim().toLowerCase().startsWith('javascript:'))
        ) {
          el.removeAttribute(attr.name);
        }
      });
    });
    return tpl.innerHTML;
  };

  const formatPrice = (price) => {
    const num = Number(price);
    if (Number.isNaN(num)) return `${window.StoreDB.currency}${price ?? ''}`;
    return `${window.StoreDB.currency}${num.toLocaleString('en-IN')}`;
  };

  const showToast = (msg) => {
    dom.toast.textContent = msg;
    dom.toast.classList.add('show');
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => dom.toast.classList.remove('show'), 2500);
  };

  // ==================== SMOOTH LAZY IMAGE OBSERVER ====================
  const imgObserver = new IntersectionObserver(
    (entries, obs) => {
      entries.forEach((entry) => {
        if (!entry.isIntersecting) return;
        const img = entry.target;
        const src = img.dataset.src;
        if (src) {
          img.src = src;
          img.removeAttribute('data-src');
        }
        obs.unobserve(img);
      });
    },
    { rootMargin: '220px 0px' }
  );

  const attachLazyImage = (img, wrapper, url) => {
    if (!url) {
      wrapper.classList.remove('shimmer-box');
      wrapper.style.minHeight = '120px';
      img.alt = 'No image';
      return;
    }

    wrapper.classList.add('shimmer-box');
    img.dataset.src = url;
    img.decoding = 'async';

    const done = () => {
      img.classList.add('loaded');
      wrapper.classList.remove('shimmer-box');
      wrapper.style.minHeight = '0';
    };

    img.addEventListener('load', done, { once: true });
    img.addEventListener(
      'error',
      () => {
        wrapper.classList.remove('shimmer-box');
        img.alt = 'Image unavailable';
      },
      { once: true }
    );

    if (img.complete && img.naturalWidth > 0) {
      done();
    } else {
      imgObserver.observe(img);
    }
  };

  // ==================== EVENTS CAROUSEL (Any JSONB Structure + Swipe) ====================
  const extractEventPayload = (row) => {
    if (!row || typeof row !== 'object') return {};

    let raw = row.jsonb ?? row.data ?? row.payload ?? row.content ?? row.JSONB;

    // Auto-detect custom JSONB column name if not literally named jsonb/data/payload/content
    if (raw === undefined) {
      const jsonCol = Object.keys(row).find(
        (k) =>
          !/^id$/i.test(k) &&
          row[k] !== null &&
          (typeof row[k] === 'object' || typeof row[k] === 'string')
      );
      raw = jsonCol ? row[jsonCol] : row;
    }

    return safeParseJSON(raw);
  };

  const renderEvents = () => {
    if (!state.events.length) {
      dom.eventsSection.classList.add('hidden');
      return;
    }

    dom.eventsSection.classList.remove('hidden');
    dom.eventsTrack.innerHTML = '';
    dom.eventsDots.innerHTML = '';

    state.events.forEach((ev, index) => {
      const payload = extractEventPayload(ev);
      const slide = document.createElement('div');
      slide.className = 'event-slide';

      const mediaUrl =
        payload.image ||
        payload.img ||
        payload.banner ||
        payload.media?.url ||
        payload.media?.src ||
        '';
      const videoUrl =
        payload.video || (payload.media?.type === 'video' ? payload.media.src : '');
      const title = payload.title || payload.heading || payload.name || '';
      const subtitle = payload.subtitle || payload.description || payload.subtext || '';
      const badge = payload.badge || payload.tag || '';
      const ctaObj = typeof payload.cta === 'object' ? payload.cta : null;
      const ctaLabel = ctaObj?.label || ctaObj?.text || payload.ctaText || '';
      const ctaUrl = ctaObj?.url || ctaObj?.link || payload.url || payload.link || '';
      const bgColor = payload.themeColor || payload.bgColor || '#1e2746';

      if (payload.html) {
        const htmlWrap = document.createElement('div');
        htmlWrap.className = 'event-custom-html';
        htmlWrap.innerHTML = sanitizeHTML(payload.html);
        slide.appendChild(htmlWrap);
      } else {
        slide.style.background = bgColor;
        slide.style.color = payload.textColor || '#ffffff';

        if (videoUrl) {
          const vid = document.createElement('video');
          vid.className = 'event-bg-media';
          vid.src = videoUrl;
          vid.autoplay = true;
          vid.loop = true;
          vid.muted = true;
          vid.playsInline = true;
          slide.appendChild(vid);
        } else if (mediaUrl) {
          const img = document.createElement('img');
          img.className = 'event-bg-media';
          img.alt = title || `Event ${ev.id ?? index + 1}`;
          img.src = mediaUrl;
          img.loading = index === 0 ? 'eager' : 'lazy';
          slide.appendChild(img);
        }

        const scrim = document.createElement('div');
        scrim.className = 'event-overlay-scrim';
        slide.appendChild(scrim);

        const content = document.createElement('div');
        content.className = 'event-overlay-content';

        if (badge) {
          const b = document.createElement('span');
          b.className = 'event-badge';
          b.textContent = badge;
          content.appendChild(b);
        }
        if (title) {
          const h = document.createElement('h2');
          h.className = 'event-title';
          h.textContent = title;
          content.appendChild(h);
        }
        if (subtitle) {
          const p = document.createElement('p');
          p.className = 'event-subtitle';
          p.textContent = subtitle;
          content.appendChild(p);
        }
        if (ctaLabel && ctaUrl) {
          const a = document.createElement('a');
          a.className = 'event-cta';
          a.textContent = ctaLabel;
          a.href = ctaUrl;
          content.appendChild(a);
        }

        if (!badge && !title && !subtitle && !mediaUrl && !videoUrl) {
          const fallback = document.createElement('pre');
          fallback.style.margin = '0';
          fallback.style.fontSize = '12px';
          fallback.style.whiteSpace = 'pre-wrap';
          fallback.textContent = JSON.stringify(payload, null, 2);
          content.appendChild(fallback);
        }

        slide.appendChild(content);
      }

      dom.eventsTrack.appendChild(slide);

      const dot = document.createElement('button');
      dot.type = 'button';
      dot.className = `event-dot ${index === 0 ? 'active' : ''}`;
      dot.ariaLabel = `Event ${index + 1}`;
      dot.addEventListener('click', () => {
        goToEvent(index);
        restartEventAutoplay();
      });
      dom.eventsDots.appendChild(dot);
    });

    if (state.events.length <= 1) {
      dom.eventsDots.classList.add('hidden');
    } else {
      dom.eventsDots.classList.remove('hidden');
      goToEvent(0);
      restartEventAutoplay();
    }
  };

  const goToEvent = (idx) => {
    const total = state.events.length;
    if (!total) return;
    state.currentEventIdx = (idx + total) % total;
    dom.eventsTrack.style.transform = `translateX(-${state.currentEventIdx * 100}%)`;
    [...dom.eventsDots.children].forEach((dot, i) => {
      dot.classList.toggle('active', i === state.currentEventIdx);
    });
  };

  const restartEventAutoplay = () => {
    clearInterval(state.eventTimer);
    if (state.events.length <= 1) return;
    state.eventTimer = setInterval(() => {
      goToEvent(state.currentEventIdx + 1);
    }, 4500);
  };

  // Smooth touch swipe support on Events Banner
  let eventTouchStartX = 0;
  dom.eventsSection.addEventListener(
    'touchstart',
    (e) => {
      eventTouchStartX = e.touches[0].clientX;
      clearInterval(state.eventTimer);
    },
    { passive: true }
  );
  dom.eventsSection.addEventListener(
    'touchend',
    (e) => {
      const diff = e.changedTouches[0].clientX - eventTouchStartX;
      if (Math.abs(diff) > 40) {
        goToEvent(state.currentEventIdx + (diff < 0 ? 1 : -1));
      }
      restartEventAutoplay();
    },
    { passive: true }
  );

  // ==================== CATEGORIES ====================
  const renderCategories = () => {
    const uniqueCats = Array.from(
      new Set(state.products.map((p) => col(p, 'CATEGORY')).filter(Boolean))
    ).sort((a, b) => String(a).localeCompare(String(b)));

    const categories = ['All', ...uniqueCats];
    dom.categoryBar.innerHTML = '';

    categories.forEach((cat) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `cat-chip ${state.activeCategory === cat ? 'active' : ''}`;
      btn.textContent = cat;
      btn.addEventListener('click', () => {
        state.activeCategory = cat;
        renderCategories();
        applyFiltersAndRender();
      });
      dom.categoryBar.appendChild(btn);
    });
  };

  // ==================== PRODUCT CARDS (3x3 GRID) ====================
  const createReelSVG = () => `
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M16.94 4h-9.88A3.06 3.06 0 0 0 4 7.06v9.88A3.06 3.06 0 0 0 7.06 20h9.88A3.06 3.06 0 0 0 20 16.94V7.06A3.06 3.06 0 0 0 16.94 4zM15.5 4.8l1.7 3.2h-2.5l-1.7-3.2h2.5zm-5 0l1.7 3.2H9.7L8 4.8h2.5zm-1.1 9.8v-4.2c0-.48.53-.78.94-.53l3.6 2.1c.4.24.4.82 0 1.06l-3.6 2.1c-.41.25-.94-.05-.94-.53z"/>
    </svg>
  `;

  const spawnTouchRipple = (card, e) => {
    const rect = card.getBoundingClientRect();
    const clientX = e.touches ? e.touches[0].clientX : e.clientX;
    const clientY = e.touches ? e.touches[0].clientY : e.clientY;
    const size = Math.max(rect.width, rect.height) * 0.55;

    const ripple = document.createElement('span');
    ripple.className = 'touch-ripple';
    ripple.style.width = `${size}px`;
    ripple.style.height = `${size}px`;
    ripple.style.left = `${clientX - rect.left - size / 2}px`;
    ripple.style.top = `${clientY - rect.top - size / 2}px`;

    card.appendChild(ripple);
    setTimeout(() => ripple.remove(), 500);
  };

  const buildProductCard = (product) => {
    const card = document.createElement('article');
    card.className = 'product-card';

    const mediaWrap = document.createElement('div');
    mediaWrap.className = 'card-media-wrap';

    const img = document.createElement('img');
    img.className = 'card-img';
    img.alt = col(product, 'PRODUCT_NAME') || 'Product';
    attachLazyImage(img, mediaWrap, col(product, 'IMAGE1'));
    mediaWrap.appendChild(img);

    // Corner Reel / Video icon integrated with INSTA_URL
    const instaUrl = col(product, 'INSTA_URL');
    if (instaUrl) {
      const reelBtn = document.createElement('a');
      reelBtn.className = 'card-reel-btn';
      reelBtn.href = instaUrl;
      reelBtn.target = '_blank';
      reelBtn.rel = 'noopener noreferrer';
      reelBtn.ariaLabel = 'Watch product reel';
      reelBtn.innerHTML = createReelSVG();
      reelBtn.addEventListener('click', (e) => e.stopPropagation());
      mediaWrap.appendChild(reelBtn);
    }

    // ONLY Image, Name, and Price on grid card
    const body = document.createElement('div');
    body.className = 'card-body';

    const name = document.createElement('h3');
    name.className = 'card-name';
    name.textContent = col(product, 'PRODUCT_NAME') || '';

    const price = document.createElement('div');
    price.className = 'card-price';
    price.textContent = formatPrice(col(product, 'PRICE'));

    body.append(name, price);
    card.append(mediaWrap, body);

    card.addEventListener('pointerdown', (e) => {
      if (e.target.closest('.card-reel-btn')) return;
      spawnTouchRipple(card, e);
    });

    card.addEventListener('click', () => openProductDetail(product));
    return card;
  };

  const renderNextBatch = () => {
    if (state.renderedCount >= state.filteredProducts.length) return;
    const frag = document.createDocumentFragment();
    const slice = state.filteredProducts.slice(
      state.renderedCount,
      state.renderedCount + state.renderBatchSize
    );
    slice.forEach((p) => frag.appendChild(buildProductCard(p)));
    dom.productsGrid.appendChild(frag);
    state.renderedCount += slice.length;
  };

  const applyFiltersAndRender = () => {
    const q = state.searchQuery.trim().toLowerCase();

    // Always ordered from last ID to 1st ID
    let list = [...state.products].sort(
      (a, b) => Number(col(b, 'ID') || 0) - Number(col(a, 'ID') || 0)
    );

    if (state.activeCategory !== 'All') {
      list = list.filter((p) => col(p, 'CATEGORY') === state.activeCategory);
    }

    if (q) {
      list = list.filter((p) => {
        const name = String(col(p, 'PRODUCT_NAME') || '').toLowerCase();
        const cat = String(col(p, 'CATEGORY') || '').toLowerCase();
        return name.includes(q) || cat.includes(q);
      });
    }

    state.filteredProducts = list;
    state.renderedCount = 0;
    dom.productsGrid.innerHTML = '';

    if (!list.length) {
      dom.emptyState.classList.remove('hidden');
    } else {
      dom.emptyState.classList.add('hidden');
      renderNextBatch();
    }
  };

  const sentinelObserver = new IntersectionObserver(
    (entries) => {
      if (entries[0].isIntersecting) renderNextBatch();
    },
    { rootMargin: '260px 0px' }
  );
  sentinelObserver.observe(dom.sentinel);

  // ==================== FULL PRODUCT DETAIL VIEW ====================
  const extractExtraAssets = (product) => {
    const extra = safeParseJSON(col(product, 'EXTRA_ASSETS'));

    // 1. Images (IMAGE1 is main image + images[] + image2, image3...)
    const imageUrls = [];
    const mainImg = col(product, 'IMAGE1');
    if (mainImg) imageUrls.push(mainImg);

    if (Array.isArray(extra.images)) {
      extra.images.forEach((item) => {
        const u = typeof item === 'string' ? item : item?.url || item?.src;
        if (u && !imageUrls.includes(u)) imageUrls.push(u);
      });
    }

    Object.keys(extra)
      .filter((k) => /^image\d+$/i.test(k))
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
      .forEach((k) => {
        const val = extra[k];
        const u = typeof val === 'string' ? val : val?.url || val?.src;
        if (u && !imageUrls.includes(u)) imageUrls.push(u);
      });

    // 2. Videos (video1, video2, ... in natural numeric order + videos[])
    const videoUrls = [];
    Object.keys(extra)
      .filter((k) => /^video\d*$/i.test(k))
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
      .forEach((k) => {
        const val = extra[k];
        const u = typeof val === 'string' ? val : val?.url || val?.src;
        if (u && !videoUrls.includes(u)) videoUrls.push(u);
      });

    if (Array.isArray(extra.videos)) {
      extra.videos.forEach((item) => {
        const u = typeof item === 'string' ? item : item?.url || item?.src;
        if (u && !videoUrls.includes(u)) videoUrls.push(u);
      });
    }

    // 3. HTML modules (html, modules, html_modules, sections)
    const htmlModules = [];
    if (typeof extra.html === 'string' && extra.html.trim()) {
      htmlModules.push({ title: '', html: extra.html });
    }
    const modArrays = [extra.modules, extra.html_modules, extra.sections].filter(Array.isArray);
    modArrays.forEach((arr) => {
      arr.forEach((m) => {
        if (typeof m === 'string' && m.trim()) {
          htmlModules.push({ title: '', html: m });
        } else if (m && (m.html || m.content || m.markup)) {
          htmlModules.push({
            title: m.title || m.heading || '',
            html: m.html || m.content || m.markup
          });
        }
      });
    });

    return {
      images: imageUrls,
      videos: videoUrls,
      description: extra.description || '',
      details: extra.details || null,
      htmlModules
    };
  };

  const renderDetailGallery = (images, productName) => {
    dom.detailGallery.innerHTML = '';
    dom.detailThumbs.innerHTML = '';

    if (!images.length) {
      dom.detailGallery.innerHTML =
        '<div class="gallery-slide"><span style="color:#5d6575;font-size:14px;">No image available</span></div>';
      dom.detailThumbs.classList.add('hidden');
      return;
    }

    images.forEach((url, idx) => {
      const slide = document.createElement('div');
      slide.className = 'gallery-slide shimmer-box';

      const img = document.createElement('img');
      img.alt = `${productName} image ${idx + 1}`;
      img.loading = idx === 0 ? 'eager' : 'lazy';
      img.src = url;

      const onDone = () => {
        img.classList.add('loaded');
        slide.classList.remove('shimmer-box');
      };

      if (img.complete && img.naturalWidth > 0) {
        onDone();
      } else {
        img.addEventListener('load', onDone, { once: true });
        img.addEventListener('error', () => slide.classList.remove('shimmer-box'), { once: true });
      }

      slide.addEventListener('click', () => {
        dom.lightboxImg.src = url;
        dom.lightbox.classList.remove('hidden');
        dom.lightbox.setAttribute('aria-hidden', 'false');
      });

      slide.appendChild(img);
      dom.detailGallery.appendChild(slide);

      if (images.length > 1) {
        const thumb = document.createElement('button');
        thumb.type = 'button';
        thumb.className = `thumb-btn ${idx === 0 ? 'active' : ''}`;
        thumb.innerHTML = `<img src="${url}" alt="Thumbnail ${idx + 1}" loading="lazy" />`;
        thumb.addEventListener('click', () => {
          dom.detailGallery.scrollTo({
            left: idx * dom.detailGallery.clientWidth,
            behavior: 'smooth'
          });
        });
        dom.detailThumbs.appendChild(thumb);
      }
    });

    dom.detailGallery.scrollLeft = 0;
    dom.detailThumbs.classList.toggle('hidden', images.length <= 1);
  };

  const renderDetailVideos = (videos) => {
    dom.detailVideosList.innerHTML = '';
    if (!videos.length) {
      dom.detailVideosSection.classList.add('hidden');
      return;
    }

    dom.detailVideosSection.classList.remove('hidden');
    videos.forEach((url) => {
      const card = document.createElement('div');
      card.className = 'video-card shimmer-box';

      const video = document.createElement('video');
      video.src = url;
      video.playsInline = true;
      video.preload = 'metadata';

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'video-play-toggle';
      btn.ariaLabel = 'Play or pause video';

      const playIcon = `<svg viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg>`;
      const pauseIcon = `<svg viewBox="0 0 24 24"><path d="M6 19h4V5H6v14zm8-14v14h4V5h-4z"/></svg>`;
      btn.innerHTML = playIcon;

      const togglePlay = () => {
        if (video.paused) {
          // Pause other playing videos for smoother audio UX
          dom.detailVideosList.querySelectorAll('video').forEach((v) => {
            if (v !== video && !v.paused) v.pause();
          });
          video.play().catch(() => {});
        } else {
          video.pause();
        }
      };

      video.addEventListener('loadeddata', () => card.classList.remove('shimmer-box'));
      video.addEventListener('error', () => card.classList.remove('shimmer-box'));
      video.addEventListener('play', () => {
        btn.innerHTML = pauseIcon;
        btn.classList.add('playing');
      });
      video.addEventListener('pause', () => {
        btn.innerHTML = playIcon;
        btn.classList.remove('playing');
      });
      video.addEventListener('ended', () => {
        btn.innerHTML = playIcon;
        btn.classList.remove('playing');
      });

      btn.addEventListener('click', togglePlay);
      video.addEventListener('click', togglePlay);

      card.append(video, btn);
      dom.detailVideosList.appendChild(card);
    });
  };

  const renderDetailSpecs = (details) => {
    dom.detailSpecsList.innerHTML = '';
    if (!details || (Array.isArray(details) && !details.length)) {
      dom.detailSpecsSection.classList.add('hidden');
      return;
    }

    const rows = [];
    if (Array.isArray(details)) {
      details.forEach((item) => {
        if (typeof item === 'string') {
          rows.push({ key: item, val: '' });
        } else if (item && typeof item === 'object') {
          rows.push({
            key: item.label || item.key || item.name || Object.keys(item)[0] || '',
            val: item.value ?? item.val ?? Object.values(item)[0] ?? ''
          });
        }
      });
    } else if (typeof details === 'object') {
      Object.entries(details).forEach(([k, v]) => rows.push({ key: k, val: String(v ?? '') }));
    }

    if (!rows.length) {
      dom.detailSpecsSection.classList.add('hidden');
      return;
    }

    dom.detailSpecsSection.classList.remove('hidden');
    rows.forEach(({ key, val }) => {
      const row = document.createElement('div');
      row.className = 'spec-row';
      row.innerHTML = `<span class="spec-key"></span><span class="spec-val"></span>`;
      row.querySelector('.spec-key').textContent = key;
      row.querySelector('.spec-val').textContent = val;
      dom.detailSpecsList.appendChild(row);
    });
  };

  const renderHtmlModules = (modules) => {
    dom.detailHtmlModules.innerHTML = '';
    if (!modules.length) {
      dom.detailHtmlModules.classList.add('hidden');
      return;
    }
    dom.detailHtmlModules.classList.remove('hidden');
    modules.forEach((mod) => {
      const box = document.createElement('div');
      box.className = 'html-module-card';
      if (mod.title) {
        const h = document.createElement('h3');
        h.className = 'html-module-title';
        h.textContent = mod.title;
        box.appendChild(h);
      }
      const inner = document.createElement('div');
      inner.innerHTML = sanitizeHTML(mod.html);
      box.appendChild(inner);
      dom.detailHtmlModules.appendChild(box);
    });
  };

  const renderSimilarProducts = (product) => {
    const category = col(product, 'CATEGORY');
    const currentId = col(product, 'ID');
    const similar = state.products
      .filter((p) => col(p, 'CATEGORY') === category && col(p, 'ID') !== currentId)
      .slice(0, 6);

    dom.similarGrid.innerHTML = '';
    if (!similar.length) {
      dom.similarSection.classList.add('hidden');
      return;
    }
    dom.similarSection.classList.remove('hidden');
    const frag = document.createDocumentFragment();
    similar.forEach((p) => frag.appendChild(buildProductCard(p)));
    dom.similarGrid.appendChild(frag);
  };

  const openProductDetail = (product) => {
    const wasAlreadyOpen = dom.detailView.classList.contains('active');
    state.activeProduct = product;

    // Pause any playing videos from previous product
    dom.detailVideosList.querySelectorAll('video').forEach((v) => v.pause());

    const assets = extractExtraAssets(product);
    const name = col(product, 'PRODUCT_NAME') || '';
    const price = formatPrice(col(product, 'PRICE'));
    const badge = col(product, 'BADGE');
    const stock = col(product, 'STOCK');
    const instaUrl = col(product, 'INSTA_URL');

    dom.detailTopTitle.textContent = name;
    dom.detailName.textContent = name;
    dom.detailPrice.textContent = price;

    if (badge) {
      dom.detailBadge.textContent = badge;
      dom.detailBadge.classList.remove('hidden');
    } else {
      dom.detailBadge.classList.add('hidden');
    }

    if (stock !== undefined && stock !== null && stock !== '') {
      const n = Number(stock);
      dom.detailStock.textContent = n > 0 ? `In Stock (${n})` : 'Out of Stock';
      dom.detailStock.classList.toggle('out', n <= 0);
      dom.detailStock.classList.remove('hidden');
    } else {
      dom.detailStock.classList.add('hidden');
    }

    if (instaUrl) {
      dom.detailInstaLink.href = instaUrl;
      dom.detailInstaLink.classList.remove('hidden');
    } else {
      dom.detailInstaLink.classList.add('hidden');
    }

    if (assets.description) {
      dom.detailDescription.textContent = assets.description;
      dom.detailDescription.classList.remove('hidden');
    } else {
      dom.detailDescription.classList.add('hidden');
    }

    renderDetailGallery(assets.images, name);
    renderDetailVideos(assets.videos);
    renderDetailSpecs(assets.details);
    renderHtmlModules(assets.htmlModules);
    renderSimilarProducts(product);

    dom.detailScrollArea.scrollTo({ top: 0, behavior: wasAlreadyOpen ? 'smooth' : 'auto' });

    if (!wasAlreadyOpen) {
      requestAnimationFrame(() => {
        dom.detailView.classList.add('active');
        dom.detailView.setAttribute('aria-hidden', 'false');
      });
      document.body.style.overflow = 'hidden';
      history.pushState({ productId: col(product, 'ID') }, '', `#product-${col(product, 'ID')}`);
    } else {
      history.replaceState({ productId: col(product, 'ID') }, '', `#product-${col(product, 'ID')}`);
    }
  };

  const closeProductDetail = (fromPopState = false) => {
    dom.detailView.classList.remove('active');
    dom.detailView.setAttribute('aria-hidden', 'true');
    document.body.style.overflow = '';
    dom.detailVideosList.querySelectorAll('video').forEach((v) => v.pause());
    if (!fromPopState && location.hash.startsWith('#product-')) {
      history.back();
    }
  };

  const closeLightbox = () => {
    dom.lightbox.classList.add('hidden');
    dom.lightbox.setAttribute('aria-hidden', 'true');
  };

  // ==================== SHARE PRODUCT ====================
  const shareCurrentProduct = async () => {
    const p = state.activeProduct;
    if (!p) return;

    const assets = extractExtraAssets(p);
    const name = col(p, 'PRODUCT_NAME') || 'Product';
    const price = formatPrice(col(p, 'PRICE'));
    const image1 = col(p, 'IMAGE1') || '';
    const instaUrl = col(p, 'INSTA_URL') || '';
    const desc = assets.description ? `\n${assets.description}` : '';

    const shareText = `${name} — ${price}${desc}${instaUrl ? `\nReel: ${instaUrl}` : ''}${image1 ? `\nImage: ${image1}` : ''}`;

    if (navigator.share) {
      try {
        const shareData = {
          title: `${name} (${price})`,
          text: shareText,
          url: instaUrl || window.location.href
        };

        if (image1 && navigator.canShare) {
          try {
            const resp = await fetch(image1);
            const blob = await resp.blob();
            const file = new File([blob], 'product.jpg', { type: blob.type || 'image/jpeg' });
            if (navigator.canShare({ files: [file] })) {
              shareData.files = [file];
            }
          } catch {
            // CORS blocked image fetch; fall back to text + URL share
          }
        }

        await navigator.share(shareData);
        return;
      } catch (err) {
        if (err.name === 'AbortError') return;
      }
    }

    try {
      await navigator.clipboard.writeText(shareText);
      showToast('Product details copied to share!');
    } catch {
      showToast('Unable to share on this browser.');
    }
  };

  // ==================== LISTENERS & BOOTSTRAP ====================
  let searchTimer = null;
  dom.searchInput.addEventListener('input', (e) => {
    state.searchQuery = e.target.value;
    dom.clearSearchBtn.classList.toggle('hidden', !state.searchQuery);
    clearTimeout(searchTimer);
    searchTimer = setTimeout(applyFiltersAndRender, 160);
  });

  dom.clearSearchBtn.addEventListener('click', () => {
    dom.searchInput.value = '';
    state.searchQuery = '';
    dom.clearSearchBtn.classList.add('hidden');
    applyFiltersAndRender();
    dom.searchInput.focus();
  });

  dom.detailGallery.addEventListener(
    'scroll',
    () => {
      if (!dom.detailThumbs.children.length) return;
      const idx = Math.round(
        dom.detailGallery.scrollLeft / Math.max(dom.detailGallery.clientWidth, 1)
      );
      [...dom.detailThumbs.children].forEach((btn, i) =>
        btn.classList.toggle('active', i === idx)
      );
    },
    { passive: true }
  );

  dom.eventsSection.addEventListener('pointerenter', () => clearInterval(state.eventTimer));
  dom.eventsSection.addEventListener('pointerleave', restartEventAutoplay);

  dom.backBtn.addEventListener('click', () => closeProductDetail(false));
  dom.shareBtn.addEventListener('click', shareCurrentProduct);
  dom.lightboxClose.addEventListener('click', closeLightbox);
  dom.lightbox.addEventListener('click', (e) => {
    if (e.target === dom.lightbox) closeLightbox();
  });

  window.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (!dom.lightbox.classList.contains('hidden')) {
      closeLightbox();
    } else if (dom.detailView.classList.contains('active')) {
      closeProductDetail(false);
    }
  });

  window.addEventListener('popstate', () => {
    if (dom.detailView.classList.contains('active')) {
      closeProductDetail(true);
    }
  });

  const init = async () => {
    try {
      const [events, products] = await Promise.all([
        window.StoreDB.fetchEvents(),
        window.StoreDB.fetchProducts()
      ]);
      state.events = Array.isArray(events) ? events : [];
      state.products = Array.isArray(products) ? products : [];

      renderEvents();
      renderCategories();
      applyFiltersAndRender();
    } catch (err) {
      console.error('Failed to initialize storefront:', err);
      showToast('Could not load products.');
    }
  };

  init();
})();