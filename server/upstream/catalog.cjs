// Derived from XUPER-HYDRA-PORT-WEBOS, commit 8987387 (MIT). See docs/PROVENANCE.md.
// Only the catalog and VOD mapping are retained. Authentication belongs to transport.mjs.
module.exports = function createCatalog(config, request) {
var moviezone = null, sessionStarting = false;
var APP_ID = config.common.appId, APK_VERSION = config.common.apkVersion;
var FIXED_MAC = config.common.macAddr || "02:00:00:00:00:00";
var FIXED_RESERVE1 = config.common.reserve1 || "";
var UA_CDN = "Ranger/4.9.4-17294ac0";
var TREE_TTL = 600000, SEARCH_TTL = 180000, SLB_TTL = 300000;
function ensureSession(cb) {
  cb(config.common.userId && config.common.userToken ? null : Object.assign(new Error("Falta una sesi?n propia v?lida."), {code:"SESSION_REQUIRED"}));
}
function call(method, params, options, cb) {
  if (typeof options === "function") cb = options;
  request(method, params).then(function (data) { cb(null, data); }, cb);
}
function firstCall(candidates, cb) {
  var index = 0;
  function next(error) {
    if (index >= candidates.length) return cb(error);
    var candidate = candidates[index++];
    call(candidate.path, candidate.bean, function (err, data) {
      if (err && err.portalCode === "portal200001") return cb(err);
      if (err) return next(err);
      cb(null, data);
    });
  }
  next();
}
function enrichCatalog(root, items, cb) { cb(items); }
var ROOT_CODES = {
    featured: "masnew_featured",
    movies: "masnew_movies",
    series: "masnew_series",
    anime: "masnew_anime",
    kids: "masnew_kids",
    free: "masnew_free",
  };
var ROOT_CATEGORY = {
    featured: "destacado",
    movies: "pelicula",
    series: "serie",
    anime: "anime",
    kids: "infantil",
    free: "gratis",
  };
function text(e) {
  return null == e ? "" : String(e);
}
function trim(e) {
  return text(e).replace(/^\s+|\s+$/g, "");
}
function imageOf(e, r) {
  var t = e && e.posterList;
  if (t && t.length)
    for (var n = 0; n < t.length; n++)
      if (t[n] && t[n].fileType === r && "" !== trim(t[n].fileUrl))
        return trim(t[n].fileUrl);
  return "icon" === r
    ? trim(
        e.iconUrl ||
          e.icon ||
          e.coverUrl ||
          e.cover ||
          e.posterUrl ||
          e.poster ||
          e.imageUrl ||
          e.image ||
          ""
      )
    : "poster" === r
      ? trim(
          e.posterUrl ||
            e.poster ||
            e.coverUrl ||
            e.cover ||
            e.iconUrl ||
            e.icon ||
            e.imageUrl ||
            e.image ||
            ""
        )
      : "stage" === r
        ? trim(
            e.backdropUrl ||
              e.backdrop ||
              e.landscapeUrl ||
              e.landscape ||
              e.wideImage ||
              e.bannerImage ||
              ""
          )
        : "";
}
function genresOf(e) {
  var r = text(e && e.tags);
  if (!r) return [];
  for (var t = r.split(","), n = [], s = 0; s < t.length; s++) {
    var a = trim(t[s]);
    a && n.push(a);
  }
  return n;
}
function itemFromAsset(e, r, t) {
  if (!e || "" === trim(e.contentId)) return null;
  var n = trim(e.programType) || "movie",
    s =
      "teleplay" === n ||
      "series" === n ||
      (e.volumnCount && parseInt(e.volumnCount, 10) > 1);
  return {
    id: trim(e.contentId),
    title: text(e.name || e.title),
    category: r || "",
    kind: t || (s ? "serie" : "película"),
    score:
      void 0 === e.score || null === e.score || "" === e.score
        ? "—"
        : text(e.score),
    year: trim(e.releaseTime || e.releaseDate)
      ? trim(e.releaseTime || e.releaseDate).slice(0, 4)
      : "—",
    duration: text(e.duration),
    genres: genresOf(e),
    director: text(e.director),
    actors: text(e.actorDisplay || e.actors),
    synopsis: text(e.description || e.synopsis),
    poster: imageOf(e, "icon") || imageOf(e, "poster"),
    landscape: imageOf(e, "poster") || imageOf(e, "stage"),
    backdrop: imageOf(e, "stage") || imageOf(e, "poster"),
    type: s ? "teleplay" : n,
    alias: text(e.alias),
    country: trim(e.originalCountry || e.country),
    releaseDate: trim(e.releaseTime || e.releaseDate),
    tagline: trim(e.viewPoint || e.tagline),
    volumeCount:
      void 0 === e.volumnCount || null === e.volumnCount
        ? parseInt(e.volumeCount, 10) || 0
        : parseInt(e.volumnCount, 10) || 0,
    updateCount:
      void 0 === e.updateCount || null === e.updateCount
        ? 0
        : parseInt(e.updateCount, 10) || 0,
    moreAudio: void 0 !== e.moreAudio ? e.moreAudio : 0,
    moreSubtitle: void 0 !== e.moreSubtitle ? e.moreSubtitle : 0,
    row: "",
    streamUrl: "",
    portal: !0,
  };
}
var treeCache = {},
  itemCache = {},
  searchCache = {},
  slbCache = null;
function pruneCache(cache, maxEntries, ttlMs) {
  if (!cache) return;
  var now = Date.now();
  var keys = Object.keys(cache);
  var valid = [];
  var i, k, entry, atVal;
  for (i = 0; i < keys.length; i++) {
    k = keys[i];
    entry = cache[k];
    atVal = (entry && typeof entry === "object" && entry.at) ? entry.at : (entry && entry._at ? entry._at : 0);
    if (ttlMs && atVal && (now - atVal > ttlMs)) {
      delete cache[k];
    } else {
      valid.push({ key: k, at: atVal });
    }
  }
  if (maxEntries && valid.length > maxEntries) {
    valid.sort(function (a, b) {
      return a.at - b.at;
    });
    var toDelete = valid.length - maxEntries;
    for (i = 0; i < toDelete; i++) {
      delete cache[valid[i].key];
    }
  }
}
function remember(e) {
  if (e && e.id) {
    if (!e._at) e._at = Date.now();
    itemCache[e.id] = e;
    pruneCache(itemCache, 300, 0);
  }
}
function itemsFromTree(e, r) {
  var t = e && e.recommendList,
    n = [],
    s = ROOT_CATEGORY[r] || "";
  if (!t || !t.length) return n;
  for (var a = 0; a < t.length; a++) {
    var o = t[a],
      i = o && o.assetList;
    if (i && i.length)
      for (var l = 0; l < i.length; l++) {
        var u = itemFromAsset(i[l], s, null);
        u &&
          ((u.row = text(o.name)),
          "free" === r &&
            /free\.kids/i.test(u.row) &&
            -1 === u.category.indexOf("infantil") &&
            (u.category += ",infantil"),
          n.push(u),
          remember(u));
      }
  }
  return n;
}
function home(e, r, t) {
  if ("function" == typeof e) {
    t = e;
    e = "movies";
    r = 1;
  } else if ("function" == typeof r) {
    t = r;
    r = 1;
  }
  e = ROOT_CODES[e] ? e : "movies";
  (r = parseInt(r, 10) || 1) < 1 && (r = 1);
  t = "function" == typeof t ? t : function () {};
  var n = e + ":" + r,
    s = treeCache[n];
  if (s && Date.now() - s.at < TREE_TTL)
    return t(null, { root: e, pageNum: r, items: s.items, cached: !0 });
  var responded = false;
  var finish = function (errRes, dataRes) {
    if (responded) return;
    responded = true;
    if (homeTimer) {
      clearTimeout(homeTimer);
      homeTimer = null;
    }
    t(errRes, dataRes);
  };
  var tryFallback = function (errOrig) {
    if (moviezone) {
      return moviezone.home(e, r, function (mzErr, mzData) {
        if (!mzErr && mzData && mzData.items && mzData.items.length) {
          console.log("[magis] usando respaldo MovieZone para " + e);
          return finish(null, mzData);
        }
        finish(errOrig);
      });
    }
    finish(errOrig);
  };
  /* v3.1.113 — El respaldo MovieZone ya NO gana la carrera a los 6 s.
     Antes, un arranque en frío (v3/snToken + v8/active por DoH, más la
     descarga del pool de semillas) tardaba más de 6 s y el catálogo entero
     salía de MovieZone aunque el portal respondiera 1-2 s después: el
     espectador veía "MovieZone" sin que el portal llegara a cargar.
     Ahora: (1) si el portal todavía está activando la sesión, se espera; y
     (2) el respaldo solo entra a los 15 s, por debajo del timeout de 21 s
     con el que la app llama al servicio, así el portal siempre tiene una
     oportunidad real y MovieZone queda como último recurso. */
  var homeHedge = function () {
    if (responded) return;
    if (sessionStarting) {
      homeTimer = setTimeout(homeHedge, 1e4);
      return;
    }
    if (moviezone) {
      console.log("[magis] portal demoró >15s en responder para " + e + ", recurriendo a MovieZone");
      moviezone.home(e, r, function (mzErr, mzData) {
        if (!mzErr && mzData && mzData.items && mzData.items.length) {
          return finish(null, mzData);
        }
      });
    }
  };
  var homeTimer = setTimeout(homeHedge, 15000);
  ensureSession(function (s) {
    if (s) return tryFallback(s);
    call(
      "getNextColumns",
      { columnCode: ROOT_CODES[e], pageNum: r, pageSize: 60, version: "" },
      function (s, a) {
        if (s) return tryFallback(s);
        var o = itemsFromTree(a, e);
        if ((!o || !o.length) && moviezone) {
          return moviezone.home(e, r, function (mzErr, mzData) {
            if (!mzErr && mzData && mzData.items && mzData.items.length) {
              console.log("[magis] portal sin títulos, usando respaldo MovieZone para " + e);
              return finish(null, mzData);
            }
            enrichCatalog(e, o, function (enriched) {
              ((treeCache[n] = { at: Date.now(), items: enriched }),
                pruneCache(treeCache, 12, TREE_TTL),
                finish(null, { root: e, pageNum: r, items: enriched, cached: !1 }));
            });
          });
        }
        enrichCatalog(e, o, function (enriched) {
          ((treeCache[n] = { at: Date.now(), items: enriched }),
            pruneCache(treeCache, 12, TREE_TTL),
            finish(null, { root: e, pageNum: r, items: enriched, cached: !1 }));
        });
      }
    );
  });
}
function search(e, r, t) {
  if ("function" == typeof r) {
    t = r;
    r = 1;
  }
  t = "function" == typeof t ? t : function () {};
  var n = trim(e);
  if (!n) return t(null, { items: [] });
  var page = Math.max(1, parseInt(r, 10) || 1),
    cacheKey = n.toLowerCase() + ":p" + page,
    s = searchCache[cacheKey];
  if (s && Date.now() - s.at < SEARCH_TTL)
    return t(null, { items: s.items, cached: !0 });
  var tryFallback = function (errOrig) {
    if (moviezone) {
      return moviezone.search(n, page, function (mzErr, mzData) {
        if (!mzErr && mzData && mzData.items && mzData.items.length) {
          console.log("[magis] usando búsqueda MovieZone para " + n);
          return t(null, mzData);
        }
        t(errOrig);
      });
    }
    t(errOrig);
  };
  ensureSession(function (e) {
    if (e) return tryFallback(e);
    call(
      "v3/searchByName",
      {
        value: n,
        type: "1",
        columnId: "",
        filter: "",
        pageNum: page,
        pageSize: 50,
      },
      function (e, rResp) {
        if (e) return tryFallback(e);
        var s = rResp && rResp.searchItemList,
          a = [],
          o = {};
        if (s && s.length)
          for (var i = 0; i < s.length; i++) {
            var l = s[i] && s[i].itemList;
            if (l && l.length)
              for (var u = 0; u < l.length; u++) {
                var d = itemFromAsset(l[u], "", null);
                d && !o[d.id] && ((o[d.id] = !0), a.push(d), remember(d));
              }
          }
        if ((!a || !a.length) && moviezone) {
          return moviezone.search(n, page, function (mzErr, mzData) {
            if (!mzErr && mzData && mzData.items && mzData.items.length) {
              console.log("[magis] portal sin resultados, usando búsqueda MovieZone para " + n);
              return t(null, mzData);
            }
            searchCache[cacheKey] = { at: Date.now(), items: a };
            pruneCache(searchCache, 16, SEARCH_TTL);
            t(null, { items: a, total: rResp && rResp.totalSize, cached: !1 });
          });
        }
        ((searchCache[cacheKey] = { at: Date.now(), items: a }),
          pruneCache(searchCache, 16, SEARCH_TTL),
          t(null, { items: a, total: rResp && rResp.totalSize, cached: !1 }));
      }
    );
  });
}
function detail(e, r, t) {
  var n = trim(e);
  if (!n) return r(new Error("falta contentId"));
  if (moviezone && moviezone.isMovieZoneId(n)) {
    return moviezone.detail(n, r);
  }
  ensureSession(function (e) {
    if (e) return r(e);
    var cached = itemCache[n] || null;
    var primaryType = cached && (cached.kind === "serie" || cached.type === "teleplay" || (cached.episodes && cached.episodes.length)) ? "0" : "1";
    var tryCall = function (callType, isRetry) {
      call(
        "v4/getItemData",
        {
          contentId: n,
          type: callType,
          sortType: "0",
          language: "en",
          macAddr: FIXED_MAC,
        },
        function (err, s) {
          if (err && !isRetry) {
            var altType = callType === "1" ? "0" : "1";
            return tryCall(altType, !0);
          }
          var a = itemCache[n] || cached || null;
          if (err) return r(err);
          var o = s && s.assetData;
          if (!o)
            return a
              ? r(null, { item: a, episodes: [], seasons: [] })
              : r(new Error("el portal no devolvió datos del título"));
          var i = itemFromAsset(o, a ? a.category : "", null);
          (a && ((i.row = a.row), (i.category = a.category)), remember(i));
          var l = [],
            u = o.simpleProgramList;
          if (u && u.length)
            for (var d = 0; d < u.length; d++) {
              var c = u[d];
              c &&
                l.push({
                  id: trim(c.contentId),
                  title: text(c.name),
                  name: text(c.name),
                  number:
                    void 0 === c.seriesNumber || null === c.seriesNumber
                      ? d + 1
                      : c.seriesNumber,
                  duration: text(c.duration),
                  quality: text(c.quality),
                  picture: text(
                    c.picture ||
                      c.pic ||
                      c.image ||
                      c.cover ||
                      c.posterUrl ||
                      c.poster
                  ),
                  description: text(
                    c.description ||
                      c.desc ||
                      c.synopsis ||
                      c.shortDescription ||
                      c.introduce
                  ),
                });
            }
          var f = [],
            m = o.sameSeasonSeriesList;
          if (m && m.length)
            for (var p = 0; p < m.length; p++)
              m[p] &&
                trim(m[p].contentId) &&
                f.push({ id: trim(m[p].contentId), number: m[p].seasonNumber });
          r(null, { item: i, episodes: l, seasons: f });
        }
      );
    };
    tryCall(primaryType, !1);
  });
}
function slbBean() {
  return {
    hasPay: "0",
    userIdentity: "1",
    type: "merge",
    appVer: APK_VERSION,
    lang: "es",
    encMediaSupported: 1,
    liveCodeList: ["masnew_live"],
    appParams: "",
    reserve1: FIXED_RESERVE1,
    pipFlag: "0",
  };
}
function isCfl(e) {
  for (
    var r = e.slice(e.lastIndexOf("?") + 1).split("&"), t = 0;
    t < r.length;
    t++
  )
    if ("sign_type=cfl" === trim(r[t])) return !0;
  return !1;
}
function withScheme(e) {
  var r = trim(e).replace(/\/+$/, "");
  return (
    (r = r.replace(/^http:\/\//i, "https://")),
    /^https:\/\//.test(r) ? r : "https://" + r
  );
}
function vodCdns(e) {
  var r = [],
    t = e && e.cdn_list;
  if (!t || !t.length) return r;
  for (var n = 0; n < t.length; n++) {
    var s = t[n];
    if (s && "vod" === trim(s.tag))
      for (var a = s.url_list || [], o = 0; o < a.length; o++) {
        var i = a[o],
          l = trim(i && i.url);
        if (
          (isCfl(l) || "cfl" === trim(i && i.sign_type)) &&
          "free" === trim(i && i.tag)
        ) {
          var u = [withScheme(s.main_addr)],
            d = trim(s.spared_addr);
          (d && -1 === u.indexOf(withScheme(d)) && u.push(withScheme(d)),
            r.push({ bases: u, auth: l }));
          break;
        }
      }
  }
  if (!r.length)
    for (var c = 0; c < t.length; c++) {
      var f = t[c];
      if (f && "vod" === trim(f.tag))
        for (var m = f.url_list || [], p = 0; p < m.length; p++) {
          var v = m[p],
            h = trim(v && v.url);
          if (
            h &&
            ("free" === trim(v && v.tag) || -1 !== h.indexOf("tag=free"))
          ) {
            var g = [withScheme(f.main_addr)],
              S = trim(f.spared_addr);
            (S && -1 === g.indexOf(withScheme(S)) && g.push(withScheme(S)),
              r.push({ bases: g, auth: h }));
            break;
          }
        }
    }
  return r;
}
function getSlb(e) {
  if (slbCache && Date.now() < slbCache.at + SLB_TTL)
    return e(null, slbCache.slb);
  firstCall(
    [
      { path: "v15/getSlbInfo", bean: slbBean() },
      { path: "v14/getSlbInfo", bean: slbBean() },
    ],
    function (r, t) {
      return r
        ? e(r)
        : vodCdns(t).length
          ? ((slbCache = { at: Date.now(), slb: t }), void e(null, t))
          : e(new Error("el portal no expuso CDN de vod libre"));
    }
  );
}
function fieldNumber(e) {
  var r = text(e).match(/(\d+(?:\.\d+)?)/);
  return r ? parseFloat(r[1]) : 0;
}
function trackHeight(e) {
  var r = fieldNumber(e && (e.videoHeight || e.height || e.pixelHeight));
  if (r) return r;
  var t = text(
      e && (e.resolution || e.videoResolution || e.quality)
    ).toLowerCase(),
    n = t.match(/\d{3,4}\s*[x×]\s*(\d{3,4})/);
  return n
    ? parseInt(n[1], 10)
    : /\b(4k|uhd|2160)\b/.test(t)
      ? 2160
      : /\b1440\b/.test(t)
        ? 1440
        : /\b1080\b|\bfhd\b/.test(t)
          ? 1080
          : /\b720\b|\bhd\b/.test(t)
            ? 720
            : /\b480\b|\bsd\b/.test(t)
              ? 480
              : 0;
}
function trackBitrateKbps(e) {
  var r =
      e &&
      (e.videoBitrate ||
        e.videoBitRate ||
        e.bitrate ||
        e.bitRate ||
        e.rate ||
        ""),
    t = fieldNumber(r),
    n = text(r).toLowerCase();
  return /mbps|m\b/.test(n) ? 1e3 * t : t > 1e4 ? t / 1e3 : t;
}
function trackFrameRate(e) {
  return fieldNumber(e && (e.frameRate || e.fps || e.videoFps));
}
function trackSummary(e) {
  return {
    codec: trim(e && e.encodeFormat).toUpperCase(),
    format: trim(e && e.videoFormat).toLowerCase(),
    quality: trim(e && e.quality),
    audio: trim(e && e.audioInfo),
    height: trackHeight(e),
    bitrateKbps: trackBitrateKbps(e),
    frameRate: trackFrameRate(e),
  };
}
function durationSeconds(e) {
  var r = trim(e);
  if (!r) return 0;
  if (/^\d{1,2}:\d{2}:\d{2}$/.test(r)) {
    var t = r.split(":");
    return (
      3600 * parseInt(t[0], 10) + 60 * parseInt(t[1], 10) + parseInt(t[2], 10)
    );
  }
  var n = fieldNumber(r);
  return n > 1e5 ? n / 1e3 : n;
}
function mediaScore(e) {
  var r = trim(e && e.encodeFormat)
      .toLowerCase()
      .replace(/[^a-z0-9]/g, ""),
    t = trim(e && e.videoFormat).toLowerCase(),
    n = -1 !== r.indexOf("h264") || -1 !== r.indexOf("avc"),
    s = -1 !== r.indexOf("h265") || -1 !== r.indexOf("hevc"),
    a = "mp4" === t,
    o = trackSummary(e),
    i = 0;
  return (
    (i += n ? 0 : s ? 80 : 160),
    /av1|vp9|10bit|hdr/.test(r) && (i += 500),
    a || (i += 2e3),
    o.frameRate > 30 && (i += 300 + o.frameRate),
    o.bitrateKbps > 9e3 ? (i += 250) : o.bitrateKbps > 6500 && (i += 80),
    i
  );
}
/* Preferencias de reproducción enviadas por la app (webOS 3.x no decodifica
   HEVC/4K en muchos modelos): techo de calidad por altura y castigo a códecs
   que el panel no soporta. Sin preferencias se mantiene el orden anterior. */
var xQualityPref = "auto",
  xHevcOk = !0,
  xUhdOk = !1;
function xTier(e) {
  var t = "2160" === xQualityPref || ("auto" === xQualityPref && xUhdOk);
  return t
    ? e >= 2e3
      ? 1
      : e >= 1e3
        ? 2
        : e >= 700
          ? 3
          : 4
    : "720" === xQualityPref
      ? e >= 700 && e < 2e3
        ? e < 1e3
          ? 1
          : 3
        : e < 700
          ? 2
          : 4
      : e >= 1e3 && e < 2e3
        ? 1
        : e >= 700 && e < 1e3
          ? 2
          : e < 700
            ? 3
            : 4;
}
function audioTrackPenalty(e) {
  var a = trim((e && (e.audioInfo || e.audio || e.language)) || "").toLowerCase();
  if (!a) return 0;
  if (/latino|latam|419|\b(?:mx|co|ar|cl|pe|ve|ec|uy|py|bo|do|pr)\b|am[eé]rica latina/.test(a))
    return 0;
  if (/^(?:es|spa|esp)\b|español|spanish/.test(a)) {
    if (/españa|espana|castellano|\bes\b/.test(a)) return 400;
    return 50;
  }
  if (/^(?:en|eng|ing)\b|english|ingl[eé]s/.test(a)) return 250;
  if (/^(?:pt|por|bra)\b|portugu[eé]s|brasil|brazil/.test(a)) return 1500;
  return 300;
}
function xQScore(e) {
  var t = trackHeight(e),
    r = mediaScore(e) + 1e3 * xTier(t) + audioTrackPenalty(e),
    n = trim(e && e.encodeFormat)
      .toLowerCase()
      .replace(/[^a-z0-9]/g, "");
  if (!xUhdOk && t >= 2000) r += 8000;
  return xHevcOk || !/h265|hevc|av1|vp9|10bit|hdr/.test(n) || (r += 4e3), r;
}
function rankTracks(e) {
  return e.slice().sort(function (e, r) {
    return xQScore(e) - xQScore(r);
  });
}
function collectTracks(e) {
  for (var r = [], t = (e && e.totalMovieList) || [], n = 0; n < t.length; n++)
    for (var s = (t[n] && t[n].movieList) || [], a = 0; a < s.length; a++)
      s[a] && trim(s[a].contentId) && r.push(s[a]);
  return (
    r.sort(function (e, r) {
      return (
        mediaScore(e) +
        audioTrackPenalty(e) -
        (mediaScore(r) + audioTrackPenalty(r))
      );
    }),
    r
  );
}
function subtitleList(e) {
  for (
    var r = [], t = (e && e.subtitleList) || [], n = 0;
    n < t.length && r.length < 30;
    n++
  ) {
    var s = t[n] && t[n].file && t[n].file[0];
    s &&
      trim(s.url) &&
      r.push({
        lang: trim(t[n].language),
        url: trim(s.url),
        format: trim(s.fileType) || "srt",
      });
  }
  return r;
}
var PLAY_TTL = 6e4,
  playCache = {},
  playWaiters = {};
function playRetryable(e) {
  var m = String((e && e.message) || e || "");
  return /no respondi[oó]|timeout|cerrada|ECONN|ETIMEDOUT|EHOSTUNREACH|ENETUNREACH|socket|no JSON|descifrar/i.test(
    m
  );
}
function loadPlay(e, r, t) {
  var n = trim(e);
  if (!n) return t(new Error("falta contentId"));
  var s = n + ":" + trim(r);
  if (playCache[s] && Date.now() < playCache[s].at + PLAY_TTL)
    return t(null, playCache[s].data);
  function a(e, r) {
    var t = playWaiters[s] || [];
    delete playWaiters[s];
    for (var n = 0; n < t.length; n++)
      try {
        t[n](e, r);
      } catch (e) {}
  }
  if (playWaiters[s]) return void playWaiters[s].push(t);
  playWaiters[s] = [t];
  /* Un fallo de red del portal (host filtrado, timeout, conexión cerrada a
     mitad) no debe dejar al espectador con "No se pudo resolver el título":
     se reintenta hasta dos veces; el host que falló ya quedó al final de la
     lista, así que el siguiente intento sale por otro host. */
  var tries = 0,
    attempt = function () {
      tries++;
      ensureSession(function (e) {
        if (e) return a(e);
        call(
          "v10/startPlayVOD",
          {
            contentId: n,
            seriesContentId: trim(r),
            startTime: 0,
            type: "1",
            columnId: 0,
            authType: "",
          },
          { urgent: !0 },
          function (e, r) {
            if (e) {
              if (tries < 3 && playRetryable(e))
                return void setTimeout(attempt, 600 * tries);
              return a(e);
            }
            var t = r && r.episodeList && r.episodeList[0],
              o = t ? collectTracks(t) : [];
            if (!t || !o.length) {
              if (tries < 2) return void setTimeout(attempt, 600);
              return a(new Error("el portal no devolvió pistas de vídeo"));
            }
            var i = { play: r, episode: t, tracks: o };
            ((playCache[s] = { at: Date.now(), data: i }),
              pruneCache(playCache, 12, PLAY_TTL),
              a(null, i));
          }
        );
      });
    };
  attempt();
}
function mediaInfo(e, r, t) {
  if (moviezone && (moviezone.isMovieZoneId(e) || moviezone.isMovieZoneId(r))) {
    return t(null, {
      name: "MovieZone",
      audio: "Español Latino",
      subtitles: [],
      tracks: [
        {
          index: 0,
          quality: "HD",
          videoCodec: "h264",
          audioCodec: "aac",
          audio: "Español Latino",
        },
      ],
      selected: {
        index: 0,
        quality: "HD",
        videoCodec: "h264",
        audioCodec: "aac",
        audio: "Español Latino",
      },
      duration: 0,
    });
  }
  loadPlay(e, r, function (e, r) {
    if (e) return t(e);
    var n = r.tracks[0];
    t(null, {
      name: text(r.play && r.play.name),
      audio: trim(n.audioInfo),
      subtitles: subtitleList(r.episode),
      tracks: r.tracks.map(trackSummary),
      selected: trackSummary(n),
      duration: durationSeconds(
        n.duration || r.episode.duration || (r.play && r.play.duration)
      ),
    });
  });
}
function rescueResolveWithMovieZone(id, series, opts, err, cb) { cb(err); }
function resolve(e, r, t, n) {
  if ("function" == typeof t) {
    n = t;
    t = {};
  }
  t = t || {};
  if (moviezone && (moviezone.isMovieZoneId(e) || moviezone.isMovieZoneId(r))) {
    return moviezone.resolve(e, r, t, n);
  }
  xQualityPref =
    "720" === trim(t.quality).toLowerCase() ||
    "save" === trim(t.quality).toLowerCase()
      ? "720"
      : "1080" === trim(t.quality).toLowerCase()
        ? "1080"
        : "2160" === trim(t.quality).toLowerCase()
          ? "2160"
          : "auto";
  xHevcOk = !(
    !1 === t.hevc ||
    "false" === String(t.hevc) ||
    "0" === String(t.hevc)
  );
  xUhdOk = !(
    !t.uhd ||
    "false" === String(t.uhd) ||
    "0" === String(t.uhd)
  );
  loadPlay(e, r, function (eErr, rPlay) {
      if (eErr) return rescueResolveWithMovieZone(e, r, t, eErr, n);
      var s = rPlay.play,
        a = rPlay.episode,
        o = rankTracks(rPlay.tracks),
        i = parseInt(t.trackIndex, 10);
      if (t.trackIndex !== undefined && !(i >= 0 && i < o.length)) return n(Object.assign(new Error('INVALID_TRACK'),{code:'INVALID_TRACK',status:400}));
      (i >= 0 && i < o.length) || (i = 0);
      for (var l = o[i], u = [], d = 0; d < o.length; d++)
        u.push(trackSummary(o[d]));
      var c = trim(
        (l.licenseList && l.licenseList[0] && l.licenseList[0].license) || ""
      );
      if (!c)
        return rescueResolveWithMovieZone(
          e,
          r,
          t,
          new Error("el portal no devolvió licencia de reproducción"),
          n
        );
      getSlb(function (slbErr, slbRes) {
        if (slbErr) return rescueResolveWithMovieZone(e, r, t, slbErr, n);
        var tCdns = vodCdns(slbRes);
        if (!tCdns.length)
          return rescueResolveWithMovieZone(
            e,
            r,
            t,
            new Error("el portal no expuso CDN de vod libre"),
            n
          );
        var o = tCdns[0],
          d = "ts" === trim(l.videoFormat).toLowerCase() ? "ts" : "mp4",
          f = "/vod/" + trim(l.contentId) + "_media." + d;
        var m = function (eAuth) {
          return {
            "Content-Auth": eAuth,
            "Content-License": c,
            "User-Agent": UA_CDN,
            App: APP_ID,
            "App-Version": APK_VERSION,
          };
        };
        for (var p = o.bases[0] + f, v = [], h = 0; h < tCdns.length; h++)
          for (var g = 0; g < tCdns[h].bases.length; g++)
            (0 === h && 0 === g) ||
              v.push({ url: tCdns[h].bases[g] + f, headers: m(tCdns[h].auth) });
        var S = "ts" === d ? "video/mp2t" : "video/mp4",
          E = trim(l.encodeFormat).toUpperCase();
        n(null, {
          url: p,
          mime: S,
          codec: E,
          quality: trim(l.quality),
          duration: durationSeconds(
            l.duration || a.duration || (s && s.duration)
          ),
          selectedTrack: trackSummary(l),
          availableTracks: u,
          trackIndex: i,
          audio: trim(l.audioInfo),
          headers: m(o.auth),
          backupUrls: v,
          subtitles: subtitleList(a),
          name: text(s && s.name),
        });
      });
    });
}
return {home:home, search:search, detail:detail, resolve:resolve};
};
