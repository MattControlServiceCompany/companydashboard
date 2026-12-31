// computations/bas-coverage.js
//
// The ONE place that decides whether the BAS schedule covers a calendar event: event x the BAS programs its space
// is mapped to x that date's effective schedule. Also holds the space map rules (name suggestions, matching a mapped
// program to a snapshot row, reading a suggestions CSV). The District Calendar tab (app/project-calendar.js,
// app/space-map.js) and tools/test-bas-coverage.js call these functions. Nothing else repeats these rules.
// Pure: no DOM, no storage, no network. Works as a browser script and as a CommonJS module.
//
// Inputs
//   snaps  en_bas_snap_<pid>  { "YYYY-MM-DD": { rows:{ "location|program": [[start,end,mode]] } } }  (app/bas-diff.js)
//   map    en_space_map_<pid> { spaces:{ "<normalized space>": { space, programs:["location|program"], offsite,
//                              confirmed, by, at } } }
//   event  en_cal_snap_<pid> row [title, start, end, allDay, location]; the space is CalendarDiff.eventPlace
// Statuses (eventCoverage): covered, short (not covered, with minutes short), nobas (no BAS schedule for this space),
//   offsite, notmapped, nocopy (no BAS copy for that kind of day), allday (no times to check),
//   unknown (not covered by the saved schedules, but a scheduling group with no saved members has a schedule that spans the event),
//   suggest (the place, or a part of it, is not in the space map and the building main schedule does not cover the event; the label suggests a fix).
// A place is looked up by findSpace (exact key first, then a form where Rm, Rm. and Room are one word). A place with several parts
// ("LHS Commons, Conf Rm") is split by splitPlace. An unmatched part of a known building is read against that building's main schedule.
// Serving units (AHU/RTU/ERV/DOAS that serve boxes, HW/CHW plants) run on requests and have no schedule to check:
//   isServingProgram. They are never suggested and never checked. Domestic hot water (DHW) is NOT serving: it is out of
//   scope (isOutOfScopeProgram). isUnchecked is the one test for both.
(function (root) {
  'use strict';

  var CD = typeof require === 'function' && typeof module !== 'undefined' ? require('../app/calendar-diff.js') : root.CalendarDiff;
  var BD = typeof require === 'function' && typeof module !== 'undefined' ? require('../app/bas-diff.js') : root.BasDiff;

  var NO_END_MIN = 60; // an event with no end time is checked for one hour
  var SUGGEST_MAX = 8; // a name that matches more programs than this is too vague to suggest
  var GENERIC = { main: 1, area: 1, room: 1, rm: 1, the: 1, and: 1, of: 1 };

  // One result for each text: the same few hundred place and program names are normalized thousands of times in one render. A pure function of the text; the table is cleared when large.
  var _normMemo = new Map();
  function norm(s) {
    if (typeof s === 'string') {
      var kept = _normMemo.get(s);
      if (kept !== undefined) return kept;
    }
    var out = String(s == null ? '' : s)
      .toLowerCase()
      .replace(/\s+/g, ' ')
      .trim();
    if (typeof s === 'string') {
      if (_normMemo.size >= 50000) _normMemo.clear();
      _normMemo.set(s, out);
    }
    return out;
  }
  // "/District/Building /Roof" -> "/district/building/roof"
  function normLoc(s) {
    return String(s || '')
      .split('/')
      .map(norm)
      .filter(Boolean)
      .join('/');
  }
  function spaceKey(space) {
    return norm(space);
  }
  // The form used to compare a place with the stored keys: Rm, Rm. and Room are one word, "#" before a number is dropped,
  // spaces and punctuation are folded. Stored keys are never rewritten.
  function canonPlace(space) {
    return norm(space)
      .replace(/#\s*(?=\d)/g, '')
      .replace(/\brm\b\.?/g, 'room')
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();
  }
  var _canonIdx = typeof WeakMap === 'function' ? new WeakMap() : null;
  function canonIndex(spaces) {
    var keys = Object.keys(spaces);
    var sig = keys.join('|');
    var c = _canonIdx && _canonIdx.get(spaces);
    if (c && c.sig === sig) return c.map;
    var map = {};
    keys.forEach(function (k) {
      var ck = canonPlace(k);
      if (!ck) return;
      var cur = map[ck];
      // two keys with one canonical form: a confirmed entry wins, else the first
      if (!cur || (!(spaces[cur] && spaces[cur].confirmed) && spaces[k] && spaces[k].confirmed)) map[ck] = k;
    });
    if (_canonIdx) _canonIdx.set(spaces, { sig: sig, map: map });
    return map;
  }
  // THE one lookup of a place in the space map: the exact key first, else the key with the same canonical form.
  // -> { key, entry } or null. Every reader of the map (coverage, actions, the Space map card) calls this.
  function findSpace(spaces, place) {
    if (!spaces || !place) return null;
    var k = spaceKey(place);
    if (spaces[k]) return { key: k, entry: spaces[k] };
    var hit = canonIndex(spaces)[canonPlace(place)];
    return hit ? { key: hit, entry: spaces[hit] } : null;
  }
  function keyParts(key) {
    var p = BD.splitKey(key);
    return { location: p.location, program: p.program };
  }

  // --- serving units --------------------------------------------------------------------------
  // A plant (HW, CHW, boiler, chiller, pump), an ERV or a DOAS is serving. An AHU, RTU or MAU whose name is only its
  // tag ("AHU-2", "RTU-3A") serves boxes. An air handler named for a room ("AHU-1 - Rm 12") serves that room.
  var SERVING_WORD = /\b(hw|chw|hws|chws|hwp|chwp|boiler|chiller|pump|plant|erv|doas|hrv)\b/i;
  var BARE_UNIT = /^(ahu|rtu|mau|oau|ac|cu|hp)[-_ ]?[a-z0-9]{1,4}([/,][a-z0-9]{1,4})*$/i;
  function isServingProgram(program) {
    var p = String(program || '')
      .replace(/ #\d+$/, '')
      .trim();
    return SERVING_WORD.test(p) || BARE_UNIT.test(p);
  }

  // --- out of scope ---------------------------------------------------------------------------
  // Domestic hot water is NOT a serving unit. It is outside these checks: never suggested, never checked.
  var OUT_OF_SCOPE_WORD = /\b(dhw|domestic hot water)\b/i;
  function isOutOfScopeProgram(program) {
    return OUT_OF_SCOPE_WORD.test(String(program || ''));
  }
  // Exterior and site lighting (exterior, pole, parking lot, walkway, canopy, bollard lights). It normally runs on a photocell or
  // an astronomical clock, so an all-day schedule only enables it. The waste check skips it.
  var LIGHT_WORD = /\b(lights?|lighting)\b/i;
  var EXTERIOR_WORD = /\b(exterior|pole|poles|parking|site|outdoor|walkway|canopy|bollard|security)\b/i;
  function isExteriorLighting(program) {
    var p = String(program || '');
    return LIGHT_WORD.test(p) && EXTERIOR_WORD.test(p);
  }
  // The ONE test for "this program is never suggested, checked or listed": a serving unit or out of scope.
  function isUnchecked(program) {
    return isServingProgram(program) || isOutOfScopeProgram(program);
  }

  // --- matching a mapped program to snapshot rows ---------------------------------------------
  function programOfKey(key) {
    return keyParts(key).program.replace(/ #\d+$/, '');
  }
  // Rows of one location whose program is the named one; else whose program holds the name. [] when the location is blank.
  function matchKeys(keys, location, program) {
    var nl = normLoc(location);
    var np = norm(program);
    if (!nl || !np) return [];
    var inLoc = keys.filter(function (k) {
      return normLoc(keyParts(k).location) === nl;
    });
    var exact = inLoc.filter(function (k) {
      return norm(programOfKey(k)) === np;
    });
    if (exact.length) return exact;
    if (np.length < 4) return [];
    return inLoc.filter(function (k) {
      return norm(programOfKey(k)).indexOf(np) !== -1;
    });
  }
  // Stored program keys of a space -> the snapshot row keys they stand for (serving units dropped, order kept, no repeats).
  function resolveKeys(rows, stored) {
    var keys = Object.keys(rows || {});
    var out = [];
    (stored || []).forEach(function (s) {
      var hit = Object.prototype.hasOwnProperty.call(rows || {}, s) ? [s] : matchKeys(keys, keyParts(s).location, keyParts(s).program);
      hit.forEach(function (k) {
        if (out.indexOf(k) === -1 && !isUnchecked(programOfKey(k))) out.push(k);
      });
    });
    return out;
  }

  // --- name suggestions -----------------------------------------------------------------------
  function initials(name) {
    return String(name || '')
      .split(/\s+/)
      .filter(Boolean)
      .map(function (w) {
        return w[0].toLowerCase();
      })
      .join('');
  }
  // Does the first word of a space ("RES", "LHS") stand for the building? Initials of the building words, or the
  // first word ends with them (LHS = HS plus a leading L) or starts with them (RES = RE plus S).
  function prefixMatchesBuilding(prefix, building) {
    var t = prefix.toLowerCase();
    var ini = initials(building);
    if (!ini || t.length < 2) return false;
    return t === ini || (t.length === ini.length + 1 && (t.slice(1) === ini || t.slice(0, ini.length) === ini));
  }
  // The building a space name points to by its first word ("TAH Gym" -> Test Alpha Hall), or '' when the word
  // stands for none or for more than one of the buildings in keys.
  function buildingOfPlace(space, keys) {
    var words = String(space || '')
      .trim()
      .split(/\s+/)
      .filter(Boolean);
    if (!words.length) return '';
    var buildings = {};
    keys.forEach(function (k) {
      buildings[BD.keyBuilding(k)] = 1;
    });
    var hit = Object.keys(buildings).filter(function (b) {
      return prefixMatchesBuilding(words[0], b);
    });
    return hit.length === 1 ? hit[0] : '';
  }
  // suggestPrograms(space, keys) -> row keys. The first word names the building; the other words (and any room number)
  // name programs of that building. Serving units are never suggested. [] when nothing matches or the name is vague.
  function suggestPrograms(space, keys) {
    var words = String(space || '')
      .trim()
      .split(/\s+/)
      .filter(Boolean);
    if (words.length < 2) return [];
    var hit = [buildingOfPlace(space, keys)];
    if (!hit[0]) return [];
    var rest = words.slice(1);
    var tokens = rest
      .map(function (w) {
        return w.toLowerCase().replace(/[^a-z0-9]/g, '');
      })
      .filter(function (w) {
        return w.length >= 3 && !GENERIC[w];
      });
    if (!tokens.length) return [];
    var out = keys.filter(function (k) {
      if (BD.keyBuilding(k) !== hit[0]) return false;
      var p = programOfKey(k);
      if (isUnchecked(p)) return false;
      var low = p.toLowerCase();
      return tokens.every(function (t) {
        return /^\d+$/.test(t) ? numberWordRe(t).test(low) : low.indexOf(t) !== -1;
      });
    });
    return out.length && out.length <= SUGGEST_MAX ? out : [];
  }

  // The regular expression of a number token, built once for each token (it was built for every program and token of every call).
  var _numberWordRe = {};
  function numberWordRe(t) {
    return _numberWordRe[t] || (_numberWordRe[t] = new RegExp('(^|[^0-9])' + t + '([^0-9]|$)'));
  }

  // --- suggestions CSV ------------------------------------------------------------------------
  // rows2d = CSV rows (first row = headers calendar_space, bas_location, bas_program, confirmed). bas_program holds one
  // or more programs separated by ";". "yes" and "confirmed" in the confirmed column count as confirmed; "assumed" and anything else is a suggestion. Returns
  // { entries:{ spaceKey: entry }, count }. keys = row keys of the newest snapshot, to turn names into row keys.
  function entriesFromCsv(rows2d, keys, who, at) {
    var head = (rows2d[0] || []).map(norm);
    var col = function (n) {
      return head.indexOf(n);
    };
    var cs = col('calendar_space');
    var cl = col('bas_location');
    var cp = col('bas_program');
    var cc = col('confirmed');
    var out = { entries: {}, count: 0, error: '' };
    if (cs < 0 || cp < 0) {
      out.error = 'The file needs the columns calendar_space and bas_program.';
      return out;
    }
    rows2d.slice(1).forEach(function (r) {
      var space = String(r[cs] || '').trim();
      if (!space) return;
      var loc = cl >= 0 ? String(r[cl] || '').trim() : '';
      var programs = [];
      String(r[cp] || '')
        .split(';')
        .map(function (x) {
          return x.trim();
        })
        .filter(Boolean)
        .forEach(function (name) {
          var hit = matchKeys(keys, loc, name);
          if (hit.length) hit.forEach(function (k) { if (programs.indexOf(k) === -1) programs.push(k); });
          else if (loc) programs.push(loc + '|' + name);
        });
      var flag = cc >= 0 ? norm(r[cc]) : '';
      out.entries[spaceKey(space)] = {
        space: space,
        programs: programs,
        offsite: false,
        confirmed: flag === 'yes' || flag === 'confirmed',
        by: who || '',
        at: at || '',
      };
      out.count++;
    });
    return out;
  }

  // --- the date's effective schedule ----------------------------------------------------------
  function dow(ymd) {
    return new Date(Date.UTC(+ymd.slice(0, 4), +ymd.slice(5, 7) - 1, +ymd.slice(8, 10))).getUTCDay();
  }
  // The copy for the date. When there is none: the newest earlier copy of the same weekday (else the nearest later one); for a
  // Monday to Thursday date with no copy of its weekday, the nearest copy of another Monday to Thursday day (the BAS runs one
  // weekday schedule on Monday to Thursday; Friday and the weekend can differ, so they are never borrowed).
  // Returns { date, rows, exact, kind } or null. kind: 'date' (the day itself), 'weekday' (same weekday), 'monthu' (Monday to Thursday).
  function pickCopy(snaps, date, days, kind) {
    var all = Object.keys(snaps || {}).filter(function (d) {
      return BD.isDate(d) && snaps[d] && snaps[d].rows && days.indexOf(dow(d)) !== -1;
    }).sort();
    if (!all.length) return null;
    var before = all.filter(function (d) { return d < date; });
    var pick = before.length ? before[before.length - 1] : all[0];
    return { date: pick, rows: snaps[pick].rows, exact: false, kind: kind };
  }
  // The weekend base (Matt 2026-12-07: every building is unoccupied on the weekend; group and location schedules then add time): when
  // there is no stored copy of a Saturday or Sunday, a copy is COMPUTED here at read time: every program of the newest weekday copy,
  // each with no occupied block. { date:null, kind:'weekend', exact:false, rows }. Nothing is stored. A stored Saturday or Sunday copy
  // still wins (the first two returns). Group and location schedules for the date are added by groupEffectOn, the one reader.
  function weekendBase(snaps) {
    var weekdays = Object.keys(snaps || {}).filter(function (d) {
      return BD.isDate(d) && snaps[d] && snaps[d].rows && dow(d) >= 1 && dow(d) <= 5;
    }).sort();
    if (!weekdays.length) return null;
    var src = snaps[weekdays[weekdays.length - 1]].rows;
    var rows = {};
    Object.keys(src).forEach(function (k) { rows[k] = []; });
    return { date: null, rows: rows, exact: false, kind: 'weekend' };
  }
  function snapshotForDate(snaps, date) {
    var all = Object.keys(snaps || {}).filter(BD.isDate);
    if (all.indexOf(date) !== -1 && snaps[date] && snaps[date].rows) return { date: date, rows: snaps[date].rows, exact: true, kind: 'date' };
    var w = dow(date);
    return pickCopy(snaps, date, [w], 'weekday') || (w >= 1 && w <= 4 ? pickCopy(snaps, date, [1, 2, 3, 4], 'monthu') : null) || (w === 0 || w === 6 ? weekendBase(snaps) : null);
  }
  // Plain words for the copy a check used, for hover text: 'Thu Oct 29 BAS copy', 'same-weekday Thu Oct 29 BAS copy', 'Mon-Thu schedule (Thu Oct 29 BAS copy)'.
  function sourceText(snap) {
    if (snap.kind === 'weekend') return 'Weekend rule (every program unoccupied) plus the group and location schedules';
    var d = BD.dateText(snap.date);
    return snap.kind === 'monthu' ? 'Mon-Thu schedule (' + d + ' BAS copy)' : (snap.exact ? '' : 'same-weekday ') + d + ' BAS copy';
  }

  // Minutes since midnight of a stored time in the calendar time zone.
  var _fmt = {};
  // One result for each (time zone, stored time): the same event times are read many times in one render (see CD.calendarDay). Numbers only.
  var _minMemo = {};
  var _minMemoSize = 0;
  function minuteOfDay(iso, tz) {
    var byTz = _minMemo[tz] || (_minMemo[tz] = new Map());
    var kept = byTz.get(iso);
    if (kept !== undefined) return kept;
    var f = (_fmt[tz] =
      _fmt[tz] || new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }));
    var o = {};
    f.formatToParts(new Date(iso)).forEach(function (x) {
      o[x.type] = x.value;
    });
    var minutes = (+o.hour % 24) * 60 + +o.minute;
    if (typeof iso === 'string') {
      if (_minMemoSize >= 50000) {
        _minMemo = {};
        _minMemoSize = 0;
        byTz = _minMemo[tz] = new Map();
      }
      byTz.set(iso, minutes);
      _minMemoSize++;
    }
    return minutes;
  }
  // The stretches of [from,to] (minutes) that the occupied blocks do not cover: [[start,end]] in order.
  function gapsOf(blocks, from, to) {
    var occ = (blocks || [])
      .filter(function (b) {
        return b[2] === 'occ';
      })
      .map(function (b) {
        return b[1] <= b[0] ? [b[0], 1440] : [b[0], b[1]];
      })
      .sort(function (a, b) {
        return a[0] - b[0];
      });
    var cur = from;
    var gaps = [];
    occ.forEach(function (b) {
      var s = Math.max(b[0], cur);
      var e = Math.min(b[1], to);
      if (e > s) {
        if (s > cur) gaps.push([cur, s]);
        cur = e;
      }
    });
    if (to > cur) gaps.push([cur, to]);
    return gaps;
  }
  // Minutes of [from,to] that the occupied blocks do not cover.
  function minutesShort(blocks, from, to) {
    return gapsOf(blocks, from, to).reduce(function (n, g) {
      return n + g[1] - g[0];
    }, 0);
  }

  // --- scheduling groups ----------------------------------------------------------------------
  // en_bas_groups_<pid> { "building|group": { building, group, schedules, members:["High School / AREA 'F' SUMMARY / Room F114", ...],
  // groupMembers:["HS NewArea F", ...] } } and its locations [{ location, building, area, schedule }].
  // WebCTRL model: a group's members are equipment paths, area paths (every program below the path) or other groups. A program is in
  // every group that lists it, directly or through nesting. Its schedules are those of all these groups plus the schedules on its own
  // location and on every parent location. groupsFor and locationsFor are the ONE membership rule.
  var MAX_NEST = 20; // longest chain of groups inside groups that is followed
  var _gidx = typeof WeakMap === 'function' ? new WeakMap() : null;
  function memberParts(m) {
    return String(m == null ? '' : m).split(/\s+\/\s+/).map(norm).filter(Boolean);
  }
  // The groups map -> { list:[{ gk, g, parts:[[...]] }], parents:{ gk:[gk] }, memo:{} }. Rebuilt when the map changed size.
  function groupIndex(groups) {
    var keys = Object.keys(groups || {});
    var sig = keys.length;
    keys.forEach(function (k) {
      sig += ':' + ((groups[k].members || []).length + '.' + (groups[k].groupMembers || []).length);
    });
    var hit = _gidx && _gidx.get(groups);
    if (hit && hit.sig === sig) return hit;
    var byName = {};
    keys.forEach(function (gk) {
      byName[BD.nameKey(groups[gk].building, groups[gk].group)] = gk;
    });
    var idx = { sig: sig, list: [], parents: {}, memo: {}, named: {} };
    keys.forEach(function (gk) {
      var g = groups[gk];
      var nested = (g.groupMembers || []).map(norm);
      idx.list.push({
        gk: gk,
        g: g,
        parts: (g.members || [])
          .filter(function (m) {
            return nested.indexOf(norm(m)) === -1;
          })
          .map(memberParts)
          .filter(function (x) {
            return x.length;
          }),
      });
      nested.forEach(function (n) {
        var child = byName[BD.nameKey(g.building, n)];
        if (child) (idx.parents[child] = idx.parents[child] || []).push(gk);
      });
    });
    if (_gidx && groups && typeof groups === 'object') _gidx.set(groups, idx);
    return idx;
  }
  // The location path of a row key as normalized parts (the district first), and the program name.
  function pathOfKey(key) {
    return {
      loc: keyParts(key).location.split('/').map(norm).filter(Boolean),
      prog: norm(programOfKey(key)),
    };
  }
  function startsWith(parts, prefix) {
    return prefix.length <= parts.length && prefix.every(function (x, i) { return x === parts[i]; });
  }
  // Does a member path cover the program? The member is the program path or a parent area path (written from the building down, the
  // district root is left out), or the short form "<area> / <program>" or "<program>".
  function memberCovers(mp, loc, prog) {
    var below = loc.length > 1 ? loc.slice(1) : loc;
    if (loc.length > 1 && mp.length > 1 && mp[0] === loc[0]) mp = mp.slice(1);
    if (startsWith(below.concat([prog]), mp)) return true;
    return mp[mp.length - 1] === prog && (mp.length === 1 || mp[mp.length - 2] === below[below.length - 1]);
  }
  // Every group that contains the program of a row key: groups that list it (equipment path or area path) and, through nested groups, the
  // groups that list those groups. A cycle is followed once. -> [group entry] (listing groups first), [] when none.
  function groupsFor(groups, key) {
    var idx = groupIndex(groups);
    if (idx.memo[key]) return idx.memo[key];
    var p = pathOfKey(key);
    var seen = {};
    var order = [];
    idx.list.forEach(function (e) {
      if (e.parts.some(function (mp) { return memberCovers(mp, p.loc, p.prog); })) {
        seen[e.gk] = true;
        order.push(e.gk);
      }
    });
    var frontier = order.slice();
    for (var depth = 0; depth < MAX_NEST && frontier.length; depth++) {
      var next = [];
      frontier.forEach(function (gk) {
        (idx.parents[gk] || []).forEach(function (pk) {
          if (seen[pk]) return;
          seen[pk] = true;
          order.push(pk);
          next.push(pk);
        });
      });
      frontier = next;
    }
    return (idx.memo[key] = order.map(function (gk) { return groups[gk]; }));
  }
  // The positions in locations (en_bas_groups.locations) of the schedules on the program's own location or on a parent location
  // (a location schedule is inherited by everything below its path; paths are compared with the district root).
  function locationsFor(locations, key) {
    var p = pathOfKey(key);
    var full = p.loc.concat([p.prog]);
    var out = [];
    (locations || []).forEach(function (l, i) {
      var lp = String(l.location || '').split('/').map(norm).filter(Boolean);
      if (lp.length && startsWith(full, lp)) out.push(i);
    });
    return out;
  }
  // The schedules of a program: those of its scheduling groups and those on its location path.
  function schedulesOf(groups, locations, key) {
    var out = [];
    groupsFor(groups, key).forEach(function (g) { out = out.concat(g.schedules || []); });
    locationsFor(locations, key).forEach(function (i) { out.push(locations[i].schedule); });
    return out;
  }
  // What the schedules of a program's scheduling groups and locations do on one date: { occ:[[from,to,'occ']], forced:[[from,to]] }.
  // The BAS copy is the effective schedule as exported on its day; a group schedule for another weekday (Mon-Thu copies
  // are borrowed for Mon, Tue, Wed) or a date, date-range or yearly schedule is invisible in it, so the group schedules are read here as well.
  // BD.effectiveBlocksOn is the one reader, called ONCE over the schedules of all the groups and locations together (priority Override >
  // Holiday > Normal; schedules with no day selected, and unoccupied periods, give no occupied time). forced = minutes a Holiday or
  // Override period makes unoccupied.
  // cache (optional, a plain object that the caller makes for ONE call and drops after) keeps the result for each set of groups and date.
  function groupEffectOn(groups, locations, key, ymd, cache) {
    var gs = groupsFor(groups, key);
    var li = locationsFor(locations, key);
    var ck = gs.length || li.length ? gs.map(function (g) { return g.building + '|' + g.group; }).concat(li.map(function (i) { return '#' + i; })).join(',') + '|' + ymd : '';
    if (ck && cache && cache[ck]) return cache[ck];
    var e = BD.effectiveBlocksOn(schedulesOf(groups, locations, key), ymd);
    var out = {
      occ: e.occ.map(function (r) { return [r[0], r[1], 'occ']; }),
      forced: e.forcedUnocc,
    };
    if (ck && cache) cache[ck] = out;
    return out;
  }
  // The main schedule of a building on one date: the schedules on the building's own location path (the district, or the district and the
  // building name, nothing below), read by BD.effectiveBlocksOn, the one reader. -> { has, occ:[[from,to,'occ']] }. has = false when the building
  // has no such schedule. A Holiday or Override unoccupied period is already left out of occ.
  function mainScheduleOn(locations, building, ymd) {
    var nb = norm(building);
    var schedules = [];
    var district = []; // a district-wide schedule (a holiday) works on every building
    (locations || []).forEach(function (l) {
      var lp = String(l.location || '').split('/').map(norm).filter(Boolean);
      if (lp.length === 2 && lp[1] === nb) schedules.push(l.schedule);
      else if (lp.length === 1) district.push(l.schedule);
    });
    if (!schedules.length) return { has: false, occ: [] };
    var e = BD.effectiveBlocksOn(schedules.concat(district), ymd);
    return { has: true, occ: e.occ.map(function (r) { return [r[0], r[1], 'occ']; }) };
  }
  // A group whose members are not saved (an empty members list) in the event's building with schedules that together span [from,to] on
  // the date: the event is probably covered by it, but the program may not be in the group. -> { group, text } or null. Group name order.
  // overrideOnly = a Holiday keeps the program unoccupied, so only the Override schedules of such a group can cover the event.
  function probableGroup(groups, building, ymd, from, to, overrideOnly) {
    var nb = norm(building);
    var list = Object.keys(groups || {})
      .map(function (k) { return groups[k]; })
      .filter(function (g) { return !(g.members || []).length && norm(g.building) === nb; })
      .sort(function (a, b) { return a.group < b.group ? -1 : a.group > b.group ? 1 : 0; });
    for (var i = 0; i < list.length; i++) {
      var g = list[i];
      var usable = (g.schedules || []).filter(function (sc) { return !overrideOnly || BD.priorityRank(sc) === 3; });
      var eff = BD.effectiveBlocksOn(usable, ymd);
      if (!eff.occ.length || minutesShort(eff.occ.map(function (r) { return [r[0], r[1], 'occ']; }), from, to)) continue;
      var texts = usable
        .filter(function (sc) {
          return BD.scheduleBlocksOn(sc, ymd).some(function (b) { return b[0] < to && b[1] > from; });
        })
        .map(BD.scheduleText);
      return { group: g.group, text: texts.join('; ') };
    }
    return null;
  }
  // The occupied blocks of blocks that are not inside the forced ranges.
  function withoutRanges(blocks, ranges) {
    var out = [];
    (blocks || []).forEach(function (b) {
      if (b[2] !== 'occ') return;
      var cur = [[b[0], b[1] <= b[0] ? 1440 : b[1]]];
      ranges.forEach(function (r) {
        var next = [];
        cur.forEach(function (x) {
          if (r[1] <= x[0] || r[0] >= x[1]) next.push(x);
          else {
            if (r[0] > x[0]) next.push([x[0], r[0]]);
            if (r[1] < x[1]) next.push([r[1], x[1]]);
          }
        });
        cur = next;
      });
      cur.forEach(function (x) { out.push([x[0], x[1], 'occ']); });
    });
    return out;
  }
  function normName(t) {
    return String(t == null ? '' : t).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  }
  // The WebCTRL schedule an event is named after, or null. The names match when, after normalizing (case, spaces, punctuation), they are
  // equal, or the schedule name has 3 or more words and the event title starts with it followed by a word break ('LHS Cheer Practice'
  // for 'LHS Cheer Practice-LHS Cheer Area'). An equal name ranks above a prefix match.
  // groups = en_bas_groups groups map; locations = its location schedules; building = the building of the event's BAS program (preferred).
  // Order: equal name, the schedule of that building, the schedule that runs on the date, a group schedule.
  // Returns { name, where, when, hours, applies, blocks, schedule } ('where' = 'Group <name>' or the location path).
  function nameRank(schedName, want) {
    var n = normName(schedName);
    if (!n) return 0;
    if (n === want) return 2;
    return n.split(' ').length >= 3 && want.indexOf(n + ' ') === 0 ? 1 : 0;
  }
  function webctrlMatch(groups, locations, title, ymd, building) {
    var want = normName(title);
    if (!want) return null;
    var hits = [];
    Object.keys(groups || {}).forEach(function (k) {
      var g = groups[k];
      (g.schedules || []).forEach(function (s) {
        var r = nameRank(s.name, want);
        if (r) hits.push({ s: s, where: 'Group ' + g.group, building: g.building, rank: r });
      });
    });
    (locations || []).forEach(function (l) {
      var r = nameRank(l.schedule.name, want);
      if (r) hits.push({ s: l.schedule, where: l.location, building: l.building, rank: r });
    });
    if (!hits.length) return null;
    var nb = normName(building);
    var score = function (h) {
      return h.rank * 4 + (nb && normName(h.building) === nb ? 2 : 0) + (BD.scheduleAppliesOn(h.s, ymd) ? 1 : 0);
    };
    var best = hits.reduce(function (a, h) { return score(h) > score(a) ? h : a; });
    return {
      name: best.s.name,
      where: best.where,
      when: BD.whenText(best.s),
      hours: BD.periodsText(best.s),
      applies: BD.scheduleAppliesOn(best.s, ymd),
      blocks: BD.scheduleBlocksOn(best.s, ymd),
      schedule: best.s,
    };
  }

  // The row keys of the newest BAS copy: { all, reps }. reps = one key per building (enough for buildingOfPlace, which only reads
  // the buildings of its keys). Cached for the snaps object while it is the same object and has the same dates.
  var _bkeys = typeof WeakMap === 'function' ? new WeakMap() : null;
  function buildingKeys(snaps) {
    var none = { all: [], reps: [] };
    if (!snaps || typeof snaps !== 'object') return none;
    var dates = Object.keys(snaps).filter(function (d) { return BD.isDate(d) && snaps[d] && snaps[d].rows; }).sort();
    if (!dates.length) return none;
    var newest = dates[dates.length - 1];
    var c = _bkeys && _bkeys.get(snaps);
    if (c && c.date === newest && c.rows === snaps[newest].rows) return c.val;
    var seen = {};
    var val = { all: Object.keys(snaps[newest].rows), reps: [] };
    val.all.forEach(function (k) {
      var b = BD.keyBuilding(k);
      if (!seen[b]) {
        seen[b] = 1;
        val.reps.push(k);
      }
    });
    if (_bkeys) _bkeys.set(snaps, { date: newest, rows: snaps[newest].rows, val: val });
    return val;
  }
  // The parts of a place: [{ orig, text, hit }]. A place that is itself a CONFIRMED map key stays whole (keys like "bes gym/commons" exist).
  // Else it is split on commas, "/", "&" and "and". A part with no building word of its own takes the first word of the first
  // part ("LHS Commons, Conf Rm" -> "LHS Commons", "LHS Conf Rm"). hit = findSpace of the part, or null.
  function splitPlace(spaces, place, bkeys) {
    var whole = findSpace(spaces, place);
    if (whole && whole.entry.confirmed) return [{ orig: place, text: place, hit: whole }]; // an unconfirmed whole key does not stop the split
    var raw = String(place || '')
      .split(/\s*(?:,|\/|&|\band\b)\s*/i)
      .map(function (x) { return x.trim(); })
      .filter(Boolean);
    if (raw.length < 2) return [{ orig: place, text: place, hit: null }];
    var lead = raw[0].split(/\s+/)[0];
    return raw.map(function (t, i) {
      var hit = findSpace(spaces, t);
      var text = t;
      if (!hit && i > 0 && !buildingOfPlace(t, bkeys)) {
        text = lead + ' ' + t;
        hit = findSpace(spaces, text);
      }
      return { orig: t, text: text, hit: hit };
    });
  }
  function lastArea(stored) {
    var parts = keyParts(stored).location.split('/').map(function (x) { return x.trim(); }).filter(Boolean);
    return parts.length > 2 ? parts[parts.length - 1] : '';
  }
  // The "suggest" result for unmatched parts. matched = parts that matched a map entry (their BAS areas are suggested).
  function suggestText(unmatched, matched, building, allKeys) {
    var names = unmatched.map(function (p) { return p.orig; });
    var areas = [];
    matched.forEach(function (p) {
      (p.hit.entry.programs || []).forEach(function (s) {
        var a = lastArea(s);
        if (a && areas.indexOf(a) === -1) areas.push(a);
      });
    });
    var t = 'Not mapped: ' + names.join(', ') + '. Suggest: schedule the whole ' + building + ' for this event';
    if (areas.length) t += ', or the areas of its mapped parts (' + areas.join(', ') + ')';
    t += '.';
    unmatched.forEach(function (p) {
      if (!/\d/.test(p.orig)) return;
      var progs = suggestPrograms(p.text, allKeys).map(function (k) { return programOfKey(k); });
      if (progs.length) t += ' Possible programs for ' + p.orig + ': ' + progs.join(', ') + '.';
    });
    return t;
  }

  // --- the one coverage function --------------------------------------------------------------
  // eventCoverage(row, ctx) -> { status, label, space, short, program, from, exact }
  //   row = [title, start, end, allDay, location]; ctx = { tz, map, snaps, groups, locations }
  //   ctx.effectCache is optional: a plain object the caller makes for one call; it keeps the group schedule effect for each group and date.
  //   locations (en_bas_groups.locations) is optional: schedules on the program's location or a parent location count like group schedules.
//   groups (en_bas_groups) is optional: the occupied periods of the schedules of a program's scheduling group that run on the event date (weekdays, a date, a date range, a yearly date) count as occupied.
  //   short = minutes the worst mapped program is unoccupied during the event; program = its row key; gaps = those stretches.
//   fromMin/toMin = the event as minutes of that day.
  // One result for each event row and each state of the inputs (map, snaps, groups, locations, time zone) in the memo of ONE build of the page input (ctx.effectCache, which the caller makes for one input and
  // drops with it): the To do view, the period view, the opportunities and the notice read the same events again. Each caller gets its own shallow copy, because coverageOf and describe add fields to the result;
  // the lists inside (gaps, keys, blocks) are never changed by a reader. Without ctx.effectCache nothing is kept.
  function eventCoverage(row, ctx) {
    var cache = ctx.effectCache;
    if (!cache || !row || typeof WeakMap !== 'function') return eventCoverageBuild(row, ctx);
    var byRow = cache.__coverage || (cache.__coverage = new WeakMap());
    var kept = byRow.get(row);
    if (kept && kept.map === ctx.map && kept.snaps === ctx.snaps && kept.groups === ctx.groups && kept.locations === ctx.locations && kept.tz === ctx.tz) {
      return Object.assign({}, kept.res);
    }
    var res = eventCoverageBuild(row, ctx);
    byRow.set(row, { map: ctx.map, snaps: ctx.snaps, groups: ctx.groups, locations: ctx.locations, tz: ctx.tz, res: res });
    return Object.assign({}, res);
  }
  function eventCoverageBuild(row, ctx) {
    var place = CD.eventPlace({ title: row[0], location: row[4] }).text;
    var res = { status: '', label: '', space: place, mapKey: '', pendingOffsite: false, title: row[0], short: 0, program: '', from: '', exact: true, source: '', fromMin: 0, toMin: 0, gaps: [], keys: [], blocks: [], blocksByKey: {} };
    var done = function (status, label) {
      res.status = status;
      res.label = label;
      return res;
    };
    if (!row[1]) return done('notmapped', 'Not mapped');
    var allDay = !!row[3] || /^\d{4}-\d{2}-\d{2}$/.test(row[1]);
    if (allDay) return done('allday', 'All-day, no times');
    var spaces = (ctx.map && ctx.map.spaces) || {};
    var bk = buildingKeys(ctx.snaps);
    var parts = place ? splitPlace(spaces, place, bk.reps) : [];
    // a part counts as mapped only when its map entry is confirmed
    var matched = parts.filter(function (p) { return p.hit && p.hit.entry.confirmed; });
    var unmatched = parts.filter(function (p) { return !(p.hit && p.hit.entry.confirmed); });
    res.unmatchedParts = unmatched.map(function (p) { return p.orig; }); // the parts of the place with no confirmed map entry (checkStatus lists them)
    var live = matched.filter(function (p) { return !p.hit.entry.offsite; });
    var date = CD.calendarDay(row[1], ctx.tz);
    var from = minuteOfDay(row[1], ctx.tz);
    var to;
    if (!row[2]) to = from + NO_END_MIN;
    else to = CD.calendarDay(row[2], ctx.tz) > date ? 1440 : minuteOfDay(row[2], ctx.tz);
    if (to <= from) to = Math.min(1440, from + NO_END_MIN);
    // The unmatched parts of a known building: read the main schedule of that building. -> null when none has a building or all are
    // covered; else the "suggest" result. The matched parts' BAS areas are part of the suggestion.
    var checkUnmatched = function () {
      var open = [];
      var building = '';
      unmatched.forEach(function (p) {
        var b = buildingOfPlace(p.text, bk.reps);
        if (!b) return;
        var m = mainScheduleOn(ctx.locations, b, date);
        if (m.has && !minutesShort(m.occ, from, to)) return;
        open.push(p);
        building = building || b;
      });
      if (!open.length) return null;
      return suggestText(open, live, building, bk.all);
    };
    if (!matched.length) {
      // nothing is mapped: the main schedule of the building decides; no building word keeps "Not mapped"
      var withBuilding = unmatched.filter(function (p) { return buildingOfPlace(p.text, bk.reps); });
      if (!withBuilding.length) {
        // the place as ONE map key (OZone and Ozone are one place); an entry marked off-site but not confirmed is named as that
        var whole = findSpace(spaces, place);
        res.mapKey = whole ? whole.key : spaceKey(place);
        res.pendingOffsite = unmatched.length > 0 && unmatched.every(function (p) {
          var h = p.hit || findSpace(spaces, p.text);
          return h && h.entry.offsite && !h.entry.confirmed;
        });
        return done('notmapped', res.pendingOffsite ? 'Marked off-site, not confirmed' : 'Not mapped');
      }
      res.fromMin = from;
      res.toMin = to;
      var sg = checkUnmatched();
      if (sg) return done('suggest', sg);
      return done('covered', 'Covered: main building schedule');
    }
    if (!live.length) return done('offsite', 'Off-site');
    var snap = snapshotForDate(ctx.snaps, date);
    if (!snap) {
      // no BAS copy for the matched parts: the unmatched parts of the place can still be read against the building main schedule
      var sg3 = unmatched.length ? checkUnmatched() : null;
      return sg3 ? done('suggest', sg3) : done('nocopy', 'No saved copy of the BAS schedule for this weekday');
    }
    res.from = snap.date;
    res.exact = snap.exact;
    res.source = sourceText(snap);
    var stored = [];
    live.forEach(function (p) {
      (p.hit.entry.programs || []).forEach(function (x) { if (stored.indexOf(x) === -1) stored.push(x); });
    });
    var keys = resolveKeys(snap.rows, stored);
    if (!keys.length) return done('nobas', 'No BAS schedule for this space');
    res.keys = keys; // every BAS program of the space (program is only the worst one, and only when short)
    res.fromMin = from;
    res.toMin = to;
    keys.forEach(function (k) {
      var eff = groupEffectOn(ctx.groups, ctx.locations, k, date, ctx.effectCache);
      var blocks = withoutRanges(snap.rows[k] || [], eff.forced).concat(eff.occ); // a Holiday or Override unoccupied period removes what the BAS copy shows
      res.blocksByKey[k] = blocks;
      var m = minutesShort(blocks, from, to);
      if (m > res.short) {
        res.short = m;
        res.program = k;
        res.blocks = blocks;
        res.gaps = gapsOf(blocks, from, to);
      }
    });
    if (!res.short) {
      var sg2 = unmatched.length ? checkUnmatched() : null;
      return sg2 ? done('suggest', sg2) : done('covered', 'Covered');
    }
    // A Holiday (or Override) schedule makes an uncovered stretch unoccupied: only a schedule with the Override priority covers the event.
    res.unoccupiedBy = BD.unoccupiedByOn(schedulesOf(ctx.groups, ctx.locations, res.program), date, res.gaps);
    res.needsOverride = res.unoccupiedBy.length > 0;
    // No saved member list to say which group holds the program: a group with no saved members whose schedule spans the event is named
    // as the probable cover. It is not a to-do (no change is known to be needed) until the members are imported.
    var maybe = probableGroup(ctx.groups, BD.keyBuilding(res.program), date, from, to, res.needsOverride);
    if (maybe) {
      res.probable = maybe;
      return done('unknown', 'Not confirmed: group ' + maybe.group + ' may cover this (' + maybe.text + '). Its rooms are not saved.');
    }
    return done('short', 'Not covered, ' + res.short + ' min short');
  }

  // --- can the shown events be compared with the BAS copies? ----------------------------------
  // checkStatus(rows, ctx) -> counts of the eventCoverage results for these events (canceled ones are not passed), plus the
  // plain reasons why some events cannot be compared. rows = [[title, start, end, allDay, location]], ctx = { tz, map, snaps }.
  //   checked = covered + short (events that could be compared); skipped = all-day and off-site events (nothing to compare).
  //   uncheckable = total - checked - skipped.
  var WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  function checkStatus(rows, ctx) {
    var copyDates = Object.keys(ctx.snaps || {}).filter(function (d) {
      return BD.isDate(d) && ctx.snaps[d] && ctx.snaps[d].rows;
    });
    var out = { total: 0, covered: 0, short: 0, unknown: 0, suggest: 0, notmapped: 0, offsite: 0, nocopy: 0, nobas: 0, allday: 0, checked: 0, skipped: 0, uncheckable: 0, noCopyDay: 0, noCopyDays: [], noPlace: 0, unmappedPlaces: [], pendingPlaces: [], notmappedPlaced: 0, pendingPlaced: 0, copies: copyDates.length, copyWeekdays: [], reasons: [], unchecked: [] };
    var seen = {};
    var pend = {};
    copyDates.forEach(function (d) {
      var w = WD[dow(d)];
      if (out.copyWeekdays.indexOf(w) === -1) out.copyWeekdays.push(w);
    });
    var order = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
    out.copyWeekdays.sort(function (a, b) { return order.indexOf(a) - order.indexOf(b); });
    (rows || []).forEach(function (row) {
      if (!row || !row[1]) return;
      out.total++;
      var c = coverageOf(row, ctx);
      if (c.state === 'edited') c.status = 'covered'; // the audit log shows the schedule was added
      if (c.status === 'notmapped') {
        out.notmapped++;
        if (c.space) {
          // places are counted by map key (OZone and Ozone are one place); events with no place are counted apart (noPlace)
          var bucket = c.pendingOffsite ? pend : seen;
          var pk = c.mapKey || spaceKey(c.space);
          var u = (bucket[pk] = bucket[pk] || { name: c.space, count: 0 });
          u.count++;
          if (c.pendingOffsite) out.pendingPlaced++;
          else out.notmappedPlaced++;
        } else out.noPlace++;
      } else out[c.status] = (out[c.status] || 0) + 1;
      // each event that cannot be checked, with the part of its place that has no confirmed map entry (the To do card lists them)
      if (['covered', 'short', 'allday', 'offsite'].indexOf(c.status) === -1) out.unchecked.push({ row: row, status: c.status, label: c.label, place: c.space, unmatched: c.unmatchedParts || [] });
      if (c.status === 'nocopy') {
        // only the events whose status is nocopy (no copy for their day, and no weekend base to read)
        var cd = CD.calendarDay(row[1], ctx.tz);
        out.noCopyDay++;
        var wn = WD[dow(cd)];
        if (out.noCopyDays.indexOf(wn) === -1) out.noCopyDays.push(wn);
      }
    });
    var byCount = function (a, b) { return b.count - a.count || (a.name < b.name ? -1 : 1); };
    out.unmappedPlaces = Object.keys(seen).map(function (k) { return seen[k]; }).sort(byCount);
    out.pendingPlaces = Object.keys(pend).map(function (k) { return pend[k]; }).sort(byCount);
    out.noCopyDays.sort(function (a, b) { return order.indexOf(a) - order.indexOf(b); });
    out.checked = out.covered + out.short;
    out.skipped = out.allday + out.offsite;
    out.uncheckable = out.total - out.checked - out.skipped;
    if (out.uncheckable > 0 || out.noCopyDay > 0) {
      if (!out.copies) out.reasons.push('No saved copy of the BAS schedule. Import one in the BAS schedules card.');
      if (out.unmappedPlaces.length) {
        out.reasons.push(out.unmappedPlaces.length + (out.unmappedPlaces.length === 1 ? ' place is' : ' places are') + ' not matched to a BAS space (' + out.notmappedPlaced + (out.notmappedPlaced === 1 ? ' event' : ' events') + '). Match them in the Space map card.');
      }
      if (out.pendingPlaces.length) {
        out.reasons.push(out.pendingPlaces.length + (out.pendingPlaces.length === 1 ? ' place is' : ' places are') + ' marked off-site, not confirmed (' + out.pendingPlaced + (out.pendingPlaced === 1 ? ' event' : ' events') + '). Confirm ' + (out.pendingPlaces.length === 1 ? 'it' : 'them') + ' in the Space map card.');
      }
      if (out.noPlace) out.reasons.push(out.noPlace + (out.noPlace === 1 ? ' event has' : ' events have') + ' no place, so it cannot be matched.');
      if (out.copies && out.noCopyDay) {
        out.reasons.push('No saved copy of the BAS schedule for ' + out.noCopyDays.join(', ') + ': ' + out.noCopyDay + (out.noCopyDay === 1 ? ' event cannot' : ' events cannot') + ' be checked. BAS schedules are saved for ' + out.copyWeekdays.join(', ') + (out.copyWeekdays.some(function (w) { return ['Mon', 'Tue', 'Wed', 'Thu'].indexOf(w) !== -1; }) ? ' (one saved schedule covers Mon-Thu)' : '') + '.');
      }
      if (out.suggest) out.reasons.push(out.suggest + (out.suggest === 1 ? ' event has' : ' events have') + ' a place (or a part of it) that is not matched to a BAS space, in a building whose main schedule does not cover the event. Match it in the Space map card, or schedule the whole building.');
      if (out.unknown) out.reasons.push(out.unknown + (out.unknown === 1 ? ' event is' : ' events are') + ' possibly covered by a scheduling group whose rooms are not saved. Import the group members to confirm.');
      if (out.nobas) out.reasons.push(out.nobas + (out.nobas === 1 ? ' event is' : ' events are') + ' in a space with no BAS schedule.');
    }
    return out;
  }

  // --- the one decision: is this event covered? ----------------------------------------------
  // coverageOf(row, ctx) is the ONE answer to "does WebCTRL run the event's rooms for the whole event?". The event badge, its hover, the
  // To do card, the counts and the saved actions all read it (eventCoverage is its calculation; nothing else decides).
  //   ctx = eventCoverage ctx + optional scheduleEdits (the schedule rows of the imported WebCTRL audit log).
  //   Returns eventCoverage's fields plus: date, covered (true when the rooms run for the whole event, or a schedule edit made in WebCTRL
  //   after the saved BAS schedule spans every uncovered stretch), state, edit.
  //   state: 'covered' | 'todo' (a change is needed) | 'edited' (needed, but the audit log shows it was added) | 'unknown' (a group with
  //   no saved rooms may cover it) | 'suggest' | 'unchecked' (cannot be compared) | 'allday'.
  // The groups and locations are the ones the rooms are IN (groupsFor, locationsFor). A schedule that has the event's name but sits in a
  // group that does not run these rooms does not cover it.
  function dayName(ymd) {
    return CD.dayLabel(ymd).replace(',', '');
  }
  // A "slow start" group starts the equipment in steps in the morning. It is not the place for the schedule of an event.
  function isStartGroup(g) {
    return /slow[\s-]*start/i.test(g.group || '');
  }
  // Is every member of group a also a member of group b, or below a member of b? (a = the smaller group; a group that holds other groups is never the smaller one)
  function isInside(idx, a, b) {
    var entryOf = function (g) { return idx.list.filter(function (e) { return e.g === g; })[0]; };
    var inner = entryOf(a).parts;
    var outer = entryOf(b).parts;
    if ((a.groupMembers || []).length || !inner.length) return false;
    return inner.every(function (m) { return outer.some(function (o) { return startsWith(m, o); }); });
  }
  // The name of the scheduling group to use for a program (row key), '' when none. keys (optional) = all programs of the event.
  // The first group that holds the program; a group of one building comes before a group that mixes buildings (made for one occasion), and
  // a smaller group inside the first one comes before it when it holds the same programs of the event: it runs less equipment.
  function groupFor(groups, key, keys) {
    var idx = groupIndex(groups);
    var memoKey = [key].concat(keys || []).join('\n');
    if (idx.named[memoKey] !== undefined) return idx.named[memoKey];
    var all = groupsFor(groups, key);
    var list = all.filter(function (g) { return !isStartGroup(g); });
    var own = list.filter(function (g) { return g.building; });
    var pick = own[0] || list[0] || all[0];
    own.forEach(function (g) {
      if (!isInside(idx, g, pick) || isInside(idx, pick, g)) return;
      var holdsSame = (keys || []).every(function (k) {
        var of = groupsFor(groups, k);
        return of.indexOf(pick) === -1 || of.indexOf(g) !== -1;
      });
      if (holdsSame) pick = g;
    });
    return (idx.named[memoKey] = pick ? pick.group : '');
  }
  // A schedule edit in the imported WebCTRL audit log (rows with a block, ctx.scheduleEdits) made AFTER the saved BAS schedule the check
  // used (c.from) on the event's weekday, at the event's program location or one of its parent areas (a path prefix; a building-level edit
  // counts for every program of the building, a room-level edit only for programs in that room), with hours that overlap an uncovered
  // stretch. The edits together must span every uncovered stretch. The log names the location, not the group.
  // Under a Holiday (c.needsOverride) only an edit with the Override priority counts.
  // Returns the newest such edit { ymd, operator } or null.
  function webctrlEditFor(edits, c, date) {
    var weekday = dayName(date).split(' ')[0];
    var building = norm(BD.keyBuilding(c.program));
    var area = norm(BD.areaOf(BD.splitKey(c.program).location));
    var atLocation = function (e) {
      var ea = norm(e.area);
      return !ea || area === ea || area.indexOf(ea + ' / ') === 0;
    };
    var overlaps = function (e) {
      return e.block.iv.some(function (x) {
        return c.gaps.some(function (g) { return x[0] < g[1] && x[1] > g[0]; });
      });
    };
    var hits = (edits || []).filter(function (e) {
      return e.block && (!c.needsOverride || BD.priorityRank(e.block) === 3) && e.ymd > c.from && norm(e.building) === building && e.block.days.indexOf(weekday) !== -1 && atLocation(e) && overlaps(e);
    });
    if (!hits.length || !c.gaps.length) return null;
    var occupied = [];
    hits.forEach(function (e) {
      e.block.iv.forEach(function (x) { occupied.push([x[0], x[1], 'occ']); });
    });
    var spanned = c.gaps.every(function (g) { return minutesShort(occupied, g[0], g[1]) === 0; });
    if (!spanned) return null;
    var newest = hits.slice().sort(function (a, b) { return a.iso < b.iso ? 1 : a.iso > b.iso ? -1 : 0; })[0];
    return { ymd: newest.ymd, operator: newest.operator || '' };
  }
  function coverageOf(row, ctx) {
    var c = eventCoverage(row, ctx);
    c.date = row[1] ? CD.calendarDay(row[1], ctx.tz) : '';
    c.edit = null;
    c.covered = c.status === 'covered';
    if (c.status === 'covered') c.state = 'covered';
    else if (c.status === 'short') {
      c.edit = webctrlEditFor(ctx.scheduleEdits, c, c.date);
      c.covered = !!c.edit;
      c.state = c.edit ? 'edited' : 'todo';
    } else if (c.status === 'unknown' || c.status === 'suggest' || c.status === 'allday') c.state = c.status;
    else c.state = 'unchecked';
    return c;
  }

  // --- the words of a coverage result ----------------------------------------------------------
  // describe(c, ctx) adds the plain words to a coverageOf result and returns it: c.hover, and for a to-do c.why, c.runBy, c.endsText,
  // c.doGroup, c.named. Kept apart from coverageOf so counting thousands of events builds no text.
  //   hover  Covered -> 'Covered by <schedule> in group <group>, <times>.'
  //          Not covered -> 'Not covered. <Space> is run by rooms <range> (<n> rooms, group <group>). The schedule ends <time>; the event
  //          ends <time> (<min> min uncovered). Change: in WebCTRL, group <group>, add <date>, <times>.'  Never one room of several.
  function timeRange(a, b) {
    var ca = BD.clock(a);
    var cb = BD.clock(b >= 1440 ? 0 : b);
    return (ca.slice(-2) === cb.slice(-2) ? ca.slice(0, -3) : ca) + '–' + cb;
  }
  function spansRange(spans) {
    return spans.map(function (g) { return timeRange(g[0], g[1]); }).join(', ');
  }
  function programLabel(key) {
    return BD.splitKey(key).program.replace(/ #\d+$/, '');
  }
  function natural(a, b) {
    return String(a).localeCompare(String(b), 'en', { numeric: true });
  }
  // The rooms an event's space is run by: 'rooms F101A–F102C (6 rooms)', 'room F114', or the program name ('AHU-9 Auditorium').
  function roomsLabel(keys) {
    var names = [];
    keys.forEach(function (k) {
      var n = programLabel(k);
      if (names.indexOf(n) === -1) names.push(n);
    });
    var rooms = names.every(function (n) { return /^room\s+\S/i.test(n); });
    if (rooms) names = names.map(function (n) { return n.replace(/^room\s+/i, ''); });
    names.sort(natural);
    var list = names.length > 3 ? names[0] + '–' + names[names.length - 1] : names.join(', ');
    if (rooms) return { text: (names.length === 1 ? 'room ' : 'rooms ') + list, count: names.length > 1 ? names.length + ' rooms' : '', rooms: true };
    return { text: list, count: names.length > 3 ? names.length + ' programs' : '', rooms: false };
  }
  function mergeTouching(blocks) {
    var out = [];
    (blocks || [])
      .filter(function (b) { return b[2] === 'occ'; })
      .map(function (b) { return b[1] <= b[0] ? [b[0], 1440] : [b[0], b[1]]; })
      .sort(function (a, b) { return a[0] - b[0]; })
      .forEach(function (b) {
        var last = out[out.length - 1];
        if (last && b[0] <= last[1]) last[1] = Math.max(last[1], b[1]);
        else out.push([b[0], b[1]]);
      });
    return out;
  }
  function holding(blocks, from, to) {
    return mergeTouching(blocks).filter(function (b) { return b[0] <= from && b[1] >= to; })[0] || null;
  }
  function clk(m) {
    return BD.clock(m >= 1440 ? 0 : m);
  }
  // 'The schedule ends 4:00 PM; the event ends 8:00 PM (90 min uncovered)' from the uncovered stretches of the least covered room.
  function endsText(c) {
    var occ = mergeTouching(c.blocks);
    return c.gaps
      .map(function (g) {
        var tail = ' (' + (g[1] - g[0]) + ' min uncovered)';
        if (g[1] >= c.toMin) {
          var prev = occ.filter(function (b) { return b[1] <= g[0]; }).map(function (b) { return b[1]; });
          if (!prev.length) return 'No schedule is on before the event ends at ' + clk(c.toMin) + tail;
          return 'The schedule ends ' + clk(Math.max.apply(null, prev)) + '; the event ends ' + clk(c.toMin) + tail;
        }
        if (g[0] <= c.fromMin) return 'The schedule starts ' + clk(g[1]) + '; the event starts ' + clk(c.fromMin) + tail;
        return 'The schedule is off ' + timeRange(g[0], g[1]) + ' during the event' + tail;
      })
      .join('. ');
  }
  // --- how old the WebCTRL data is (one day for each source) -------------------------------------------
  // Changes of schedules inside scheduling GROUPS are not in the audit logs (checked 2026-12-30), so a new audit log does not make the group
  // data new. The data day is therefore kept for each source:
  //   groups     the day of the last scheduling groups import (the Schedule Instances report) only
  //   locations  the newest of the BAS schedule copies (the day each was imported, else the day it is for), the audit log last day, and the
  //              scheduling groups import (the same report also holds the location rows: basSaveGroups replaces the location list)
  // o = { snaps, tz, groupsImportedAt (ISO), auditLastDay (YYYY-MM-DD) } -> { groups, locations } ('YYYY-MM-DD', '' when the site holds none).
  function dataDays(o) {
    var groups = o.groupsImportedAt ? CD.calendarDay(o.groupsImportedAt, o.tz) : '';
    var days = [groups];
    Object.keys(o.snaps || {}).forEach(function (d) {
      var s = BD.isDate(d) && o.snaps[d];
      if (!s || !s.rows) return;
      days.push(s.importedAt ? CD.calendarDay(s.importedAt, o.tz) : d);
    });
    if (o.auditLastDay && BD.isDate(o.auditLastDay)) days.push(o.auditLastDay);
    return { groups: groups, locations: days.sort().pop() || '' };
  }
  var STALE_DAYS = 7; // WebCTRL data older than this many days is not proof for an event today
  // day when it is more than STALE_DAYS days before today, else ''.
  function oldDay(day, today) {
    return day && today && CD.daysBetween(day, today) > STALE_DAYS ? day : '';
  }
  // True when one of the rooms of the event is run by a scheduling group.
  function groupRun(c, ctx) {
    return (c.keys || []).some(function (k) { return groupsFor(ctx.groups, k).length > 0; });
  }
  // The data day an event is judged from (ctx.dataDays = dataDays result): an event run by a group is judged from the group import (the
  // older of the two days), any other event from the location data. '' when unknown.
  function eventDataDay(c, ctx) {
    var d = ctx.dataDays;
    if (!d) return '';
    return groupRun(c, ctx) && d.groups ? d.groups : d.locations;
  }
  function monthDay(ymd) {
    return CD.dayLabel(ymd).replace(/^\w+, /, '');
  }
  function describe(c, ctx) {
    describeState(c, ctx);
    // An event is judged from WebCTRL data. When that data is old, a covered event is "Covered on <day> data" (it was covered then; WebCTRL
    // changes after that day are not in the site), and a to-do on a group copy that is old keeps its line with one neutral note (it may be
    // done already). c.state and c.covered stay: the counts and the actions do not move.
    var old = ctx.dataDays ? oldDay(eventDataDay(c, ctx), ctx.today) : '';
    if (old && c.covered && (c.state === 'covered' || c.state === 'edited')) {
      c.stale = old;
      c.label = 'Covered on ' + monthDay(old) + ' data';
      c.hover = 'Covered on data from ' + monthDay(old) + '. WebCTRL changes after that day are not in the site. ' + (c.hover || '');
    } else if (old && c.state === 'todo' && groupRun(c, ctx)) {
      c.stale = old;
      c.oldNote = "The site's copy of this group is from " + monthDay(old) + '. Check WebCTRL first.';
      c.hover = (c.hover || '') + ' ' + c.oldNote;
    }
    return c;
  }
  function describeState(c, ctx) {
    var space = c.space || 'This place';
    if (c.state === 'covered' && c.keys.length) {
      var key = c.keys[0];
      var hit = null; // the schedule that spans the event; the highest priority one is the one that runs
      groupsFor(ctx.groups, key).forEach(function (g) {
        (g.schedules || []).forEach(function (s) {
          var b = holding(BD.scheduleBlocksOn(s, c.date), c.fromMin, c.toMin);
          if (b && (!hit || BD.priorityRank(s) > hit.rank)) hit = { name: s.name, group: g.group, b: b, rank: BD.priorityRank(s) };
        });
      });
      if (hit) c.hover = 'Covered by ' + hit.name + ' in group ' + hit.group + ', ' + timeRange(hit.b[0], hit.b[1]) + '.';
      else {
        var own = holding(c.blocksByKey[key], c.fromMin, c.toMin);
        c.hover = 'Covered by the BAS schedule' + (own ? ', ' + timeRange(own[0], own[1]) : '') + '.';
      }
    } else if (c.state === 'covered') c.hover = 'Covered by the main schedule of the building.';
    else if (c.state === 'edited') {
      c.hover = 'Covered. A schedule was added in WebCTRL on ' + BD.dateText(c.edit.ymd) + (c.edit.operator ? ' by ' + c.edit.operator : '') + '. The saved BAS schedule does not show it yet.';
    } else if (c.state === 'todo') {
      var groups = [];
      c.keys.forEach(function (k) {
        var g = groupFor(ctx.groups, k, c.keys);
        if (g && groups.indexOf(g) === -1) groups.push(g);
      });
      c.doGroup = groupFor(ctx.groups, c.program, c.keys);
      var rl = roomsLabel(c.keys);
      var extra = [rl.count, groups.length ? (groups.length === 1 ? 'group ' : 'groups ') + groups.join(', ') : ''].filter(Boolean).join(', ');
      c.runBy = space + ' is run by ' + rl.text + (extra ? ' (' + extra + ')' : '');
      c.endsText = endsText(c);
      c.blockedText = c.needsOverride ? (c.unoccupiedBy.length > 1 ? ' The schedules ' : ' The schedule ') + c.unoccupiedBy.join(' and ') + (c.unoccupiedBy.length > 1 ? ' keep' : ' keeps') + ' this space unoccupied. A Normal schedule does not change that.' : '';
      c.named = '';
      var m = webctrlMatch(ctx.groups, ctx.locations, c.title || '', c.date, BD.keyBuilding(c.program));
      var in_ = m ? (/^Group /.test(m.where) ? 'group ' + m.where.slice(6) : m.where) : '';
      var running = {};
      c.keys.forEach(function (k) {
        groupsFor(ctx.groups, k).forEach(function (g) { running['Group ' + g.group] = 1; });
        locationsFor(ctx.locations, k).forEach(function (i) { running[ctx.locations[i].location] = 1; });
      });
      if (m && m.applies && running[m.where] && c.needsOverride) {
        c.named = "A schedule with this event's name is in " + in_ + ' (' + m.hours + '), but its priority is too low.';
      } else if (m && m.applies && running[m.where]) {
        c.named = "A schedule with this event's name is in " + in_ + ' (' + m.hours + '), but it does not cover the whole event.';
      } else if (m && m.applies) {
        c.named = "A schedule with this event's name is in " + in_ + ', which does not run ' + (rl.rooms ? (c.keys.length > 1 ? 'these rooms' : 'this room') : 'this space') + '.';
      } else if (m && !m.applies) {
        c.named = "A schedule with this event's name is in " + in_ + ', but it does not run on ' + dayName(c.date) + '.';
      }
      c.why = c.runBy + '. ' + c.endsText + '.' + c.blockedText + (c.named ? ' ' + c.named : '');
      c.hover = 'Not covered. ' + c.runBy + '. ' + c.endsText + '.' + c.blockedText + ' Change: in WebCTRL, ' + (c.doGroup ? 'group ' + c.doGroup : 'the schedule of ' + programLabel(c.program)) + ', add ' + dayName(c.date) + ', ' + spansRange(c.gaps) + (c.needsOverride ? ', with Override priority' : '') + '.';
    } else if (c.state === 'unknown') {
      c.hover = 'Not confirmed. Group ' + c.probable.group + ' has a schedule (' + c.probable.text + ') that would cover it, but the rooms of that group are not saved. Import the group members to confirm.';
    } else if (c.state === 'suggest') c.hover = c.label;
    else if (c.status === 'notmapped' && c.pendingOffsite) c.hover = space + ' is marked off-site in the Space map, but not confirmed. Confirm it in the Space map card.';
    else if (c.status === 'notmapped') c.hover = space + ' is not matched to a BAS space, so it cannot be checked. Match it in the Space map card.';
    else if (c.status === 'nocopy') c.hover = 'No saved copy of the BAS schedule for this weekday, so it cannot be checked.';
    else if (c.status === 'nobas') c.hover = space + ' has no BAS schedule.';
    else if (c.status === 'offsite') c.hover = 'This place is off-site. It is not checked.';
    else c.hover = '';
    return c;
  }

  var api = {
    coverageOf: coverageOf,
    describe: describe,
    dataDays: dataDays,
    oldDay: oldDay,
    eventDataDay: eventDataDay,
    monthDay: monthDay,
    STALE_DAYS: STALE_DAYS,
    groupFor: groupFor,
    isStartGroup: isStartGroup,
    timeRange: timeRange,
    spansRange: spansRange,
    dayName: dayName,
    checkStatus: checkStatus,
    spaceKey: spaceKey,
    findSpace: findSpace,
    splitPlace: splitPlace,
    mainScheduleOn: mainScheduleOn,
    isServingProgram: isServingProgram,
    isOutOfScopeProgram: isOutOfScopeProgram,
    isUnchecked: isUnchecked,
    isExteriorLighting: isExteriorLighting,
    matchKeys: matchKeys,
    resolveKeys: resolveKeys,
    suggestPrograms: suggestPrograms,
    buildingOfPlace: buildingOfPlace,
    entriesFromCsv: entriesFromCsv,
    snapshotForDate: snapshotForDate,
    sourceText: sourceText,
    minutesShort: minutesShort,
    gapsOf: gapsOf,
    eventCoverage: eventCoverage,
    groupsFor: groupsFor,
    locationsFor: locationsFor,
    groupEffectOn: groupEffectOn,
    probableGroup: probableGroup,
    webctrlMatch: webctrlMatch,
    normName: normName,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.BasCoverage = api;
})(typeof window !== 'undefined' ? window : this);
