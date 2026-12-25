// app/ems-leads-csv.js - the CSV import and the CSV export of the EMS Leads tab (energy-department.html). Text in, text out: no
// page access, no storage. The CSV text itself is read and written by lib/csv-parser.js.
//   read(text, fields)                             -> { headers, rows, columnFields } ; columnFields[i] = the field key of column i, or ''
//   records(rows, columnFields)                    -> { records, withoutCompany }
//   addToLeads(leads, records, mode, tools)        -> { added, buildings, skipped } ; changes the leads list
//   exportText(leads, fields, tools)               -> CSV text: one row for each building, every stored field in a column
// An exported file read again gives the same leads and buildings.

const EmsLeadsCsv = (() => {
  // Field of a column -> its name in a stored building. All other fields belong to the lead.
  const BUILDING_FIELDS = {
    buildingName: 'name',
    address: 'address',
    city: 'city',
    state: 'state',
    zip: 'zip',
    buildingType: 'buildingType',
    buildingSqft: 'sqft',
    buildingNotes: 'notes',
  };

  // Other header texts that a list can have. The WHOLE header must be the text: "Status" is not a State, "Contact Name" is not a company.
  const HEADER_TEXTS = {
    company: ['company', 'customer', 'customer name', 'account', 'account name', 'prospect', 'prospect name', 'client', 'client name', 'name'],
    address: ['street', 'street address', 'address 1', 'address line 1'],
    city: ['town'],
    state: ['st'],
    zip: ['zip code', 'postal', 'postal code'],
    buildingName: ['building', 'site', 'site name', 'location', 'location name'],
    buildingSqft: ['sq ft', 'sqft', 'square feet'],
    contactName: ['contact', 'primary contact', 'primary contact name', 'contact person'],
    contactPhone: ['phone', 'phone number', 'telephone', 'contact phone number'],
    contactEmail: ['email', 'e mail', 'email address'],
    contactTitle: ['title', 'job title'],
    annualValue: ['value', 'annual value', 'revenue', 'annual revenue'],
    cscContact: ['csc', 'rep', 'sales rep', 'owner', 'account owner', 'sales team member'],
    stage: ['status', 'sales stage'],
    notes: ['note', 'comment', 'comments'],
    clientType: ['customer type', 'sector', 'industry', 'type of client'],
    saNum: ['sa', 'sa number', 'service agreement', 'contract number'],
    webctrlVersion: ['webctrl', 'bas version', 'controls version'],
    renewalDate: ['renewal', 'contract renewal', 'expiration', 'expiration date', 'expiry', 'expiry date'],
    nextActionDate: ['follow up date', 'next follow up'],
    lastContact: ['last contact'],
  };

  const headerText = (text) =>
    String(text)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();
  const nameOf = (lead) => String(lead.company || '').toLowerCase().trim();
  const isBlank = (value) => value === undefined || value === null || value === '' || (Array.isArray(value) && value.length === 0);

  function read(text, fields) {
    const table = csvParseText(text, { trim: true });
    const headers = table[0] || [];
    const fieldOfHeader = new Map();
    const known = new Set(fields.map((field) => field.key));
    Object.keys(HEADER_TEXTS).forEach((key) => {
      if (known.has(key)) HEADER_TEXTS[key].forEach((header) => fieldOfHeader.set(header, key));
    });
    fields.forEach((field) => {
      if (field.key && headerText(field.label)) fieldOfHeader.set(headerText(field.label), field.key);
    });
    const taken = new Set();
    const columnFields = headers.map((header) => {
      const key = fieldOfHeader.get(headerText(header)) || '';
      if (!key || taken.has(key)) return ''; // the first column of a field keeps it; the user gives the other one a field
      taken.add(key);
      return key;
    });
    return { headers, rows: table.slice(1).filter((row) => row.some((cell) => cell.trim())), columnFields };
  }

  function records(rows, columnFields) {
    const list = [];
    let withoutCompany = 0;
    rows.forEach((row) => {
      const lead = {};
      const building = {};
      columnFields.forEach((key, i) => {
        if (!key) return;
        const value = String(row[i] === undefined ? '' : row[i]).trim();
        if (key === 'tags') lead.tags = value.split(',').map((tag) => tag.trim()).filter(Boolean);
        else if (Object.hasOwn(BUILDING_FIELDS, key)) building[BUILDING_FIELDS[key]] = value;
        else lead[key] = value;
      });
      if (nameOf(lead)) list.push({ lead, building });
      else withoutCompany++;
    });
    return { records: list, withoutCompany };
  }

  // The same place: the same address, city and state, or the same name when one of them has no address.
  function sameBuilding(a, b, stateShown) {
    const place = (x) => [x.address, x.city, stateShown(x)].map((part) => String(part || '').toLowerCase().trim()).join('|');
    const name = (x) => String(x.name || '').toLowerCase().trim();
    if (place(a) !== '||' && place(b) !== '||') return place(a) === place(b) && (!name(a) || !name(b) || name(a) === name(b));
    return !!name(a) && name(a) === name(b);
  }

  // mode: 'merge' (rows of one company are buildings of one lead), 'separate' (one lead for each row), 'skip' (a known company is left out).
  // tools: { newLead(), newBuildingId(), now(), stateShown(building), readLead(lead) } ; readLead changes a row's texts (dates, stage) to the stored form.
  function addToLeads(leads, list, mode, tools) {
    const counts = { added: 0, buildings: 0, skipped: 0 };
    const leadByName = new Map();
    if (mode !== 'separate') leads.forEach((lead) => { if (!leadByName.has(nameOf(lead))) leadByName.set(nameOf(lead), lead); });
    const rowsOfName = {};
    list.forEach((record) => { rowsOfName[nameOf(record.lead)] = (rowsOfName[nameOf(record.lead)] || 0) + 1; });
    const newLeads = new Set();

    list.forEach((record) => {
      const name = nameOf(record.lead);
      let lead = mode === 'separate' ? null : leadByName.get(name);
      if (lead && mode === 'skip') {
        counts.skipped++;
        return;
      }
      if (!lead) {
        lead = tools.newLead();
        newLeads.add(lead);
        leads.push(lead);
        leadByName.set(name, lead);
        counts.added++;
      }
      // A value of the file fills a blank field; a value that the lead has stays.
      const values = tools.readLead(record.lead);
      Object.keys(values).forEach((key) => { if (isBlank(lead[key]) && !isBlank(values[key])) lead[key] = values[key]; });
      if (!lead.buildings) lead.buildings = [];

      const row = record.building;
      const isNew = newLeads.has(lead);
      const hasValue = Object.keys(row).some((key) => row[key]);
      const listed = { ...row };
      if (row.name === undefined) listed.name = row.address || row.city || '';
      const known = lead.buildings.some((building) => sameBuilding(row.name === undefined ? { ...row, name: '' } : row, building, tools.stateShown));
      if (!isNew && (!hasValue || known)) {
        counts.skipped++;
      } else {
        if (!listed.name && row.name === undefined && mode !== 'separate' && rowsOfName[name] > 1) listed.name = 'Location ' + (lead.buildings.length + 1);
        if (listed.notes === undefined) listed.notes = record.lead.notes || '';
        lead.buildings.push({ id: tools.newBuildingId(), name: '', address: '', city: '', state: '', zip: '', sqft: '', buildingType: '', ...listed });
        if (!isNew) counts.buildings++;
      }
      lead.updatedAt = tools.now();
    });
    newLeads.forEach((lead) => {
      if (!lead.stage) lead.stage = 'Prospect';
      if (!lead.priority) lead.priority = 'Medium';
    });
    return counts;
  }

  function cellText(value) {
    if (value === null || value === undefined) return '';
    if (Array.isArray(value)) return value.map((item) => (item && typeof item === 'object' ? JSON.stringify(item) : item)).join(', ');
    return typeof value === 'object' ? JSON.stringify(value) : String(value);
  }

  // tools: { labelOf(key), dateText(value), dateFields: [keys], stateShown(building) }
  function exportText(leads, fields, tools) {
    const columns = fields.filter((field) => field.key).map((field) => ({ key: field.key, label: field.label.replace(/\s*\*$/, '') }));
    const seen = new Set(columns.map((column) => column.key).concat('id', 'buildings', 'activity', 'createdAt', 'updatedAt'));
    leads.forEach((lead) =>
      Object.keys(lead).forEach((key) => {
        if (key.charAt(0) === '_' || seen.has(key)) return;
        seen.add(key);
        columns.push({ key, label: tools.labelOf(key) });
      }),
    );
    const isDate = new Set(tools.dateFields);
    const lines = [columns.map((column) => column.label).concat('Activity', 'Created')];
    leads.forEach((lead) => {
      const ownPlace = {};
      Object.keys(BUILDING_FIELDS).forEach((key) => { ownPlace[BUILDING_FIELDS[key]] = lead[key] || ''; });
      const places = (lead.buildings || []).slice();
      // A place that an older form stored on the lead itself gets its own row, when no building of the lead is that place.
      const hasOwnPlace = Object.keys(ownPlace).some((key) => ownPlace[key]);
      if (!places.length || (hasOwnPlace && !places.some((building) => sameBuilding(ownPlace, building, tools.stateShown)))) places.unshift(ownPlace);
      const activity = (lead.activity || []).map((entry) => [entry.time, entry.text].filter(Boolean).join(': ')).join('\n');
      places.forEach((building) =>
        lines.push(
          columns
            .map((column) => {
              if (column.key === 'state') return tools.stateShown(building);
              if (Object.hasOwn(BUILDING_FIELDS, column.key)) return cellText(building[BUILDING_FIELDS[column.key]]);
              return isDate.has(column.key) ? tools.dateText(lead[column.key]) || cellText(lead[column.key]) : cellText(lead[column.key]);
            })
            .concat(activity, String(lead.createdAt || '').split('T')[0]),
        ),
      );
    });
    return lines.map((cells) => cells.map((cell) => csvCell(cell)).join(',')).join('\r\n');
  }

  return { read, records, addToLeads, exportText, BUILDING_FIELDS };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = EmsLeadsCsv;
