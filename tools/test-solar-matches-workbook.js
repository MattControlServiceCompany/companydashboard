// test-solar-matches-workbook.js
// The Solar calculator equals the calcs-folder workbook "Solar Calc - template 2026.03.27.xlsx" (sheets "LPW - 2MGAEW", "Array Data",
// "Summary") for the columns where the two follow the same rule. Inputs and expected values below are the workbook's stored cell values,
// each labeled by sheet!cell. Run: CH_TMP_ROOT=<scratch folder> node tools/test-solar-matches-workbook.js
//
// Not asserted (the site and the workbook differ, or the workbook cell is wrong): see docs/dashboardlogic.md entry
// "Solar calculator production follows the workbook array scaling" and the list at the bottom of this file.
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const root = path.join(__dirname, '..');
let pass = 0;
const failures = [];
const ok = (c, l) => (c ? pass++ : failures.push(l));
const near = (a, b, tol) => Math.abs(a - b) <= (tol === undefined ? 0.011 : tol);

// ── Workbook inputs and stored values (LPW = 'LPW - 2MGAEW', AD = 'Array Data', SM = 'Summary') ──
const WB = {"baseline":[{"start":"2024-01-04","end":"2024-02-04","days":31,"bill":2260.82,"kwh":31496.208,"kw":82.824,"fackw":82.824,"offpk":28270.62,"ecaS":0.01677,"ecaE":0.01619,"eerS":4e-05,"eerE":4e-05,"ptsS":0.00172,"ptsE":0.00228,"tdcS":2.1174,"tdcE":2.1174},{"start":"2024-02-04","end":"2024-03-04","days":29,"bill":1772.43,"kwh":23121.528,"kw":64.2,"fackw":82.824,"offpk":21045,"ecaS":0.01619,"ecaE":0.01716,"eerS":4e-05,"eerE":4e-05,"ptsS":0.00228,"ptsE":0.00228,"tdcS":2.1174,"tdcE":2.1174},{"start":"2024-03-04","end":"2024-04-02","days":29,"bill":1424.65,"kwh":16359.76,"kw":53.16,"fackw":82.824,"offpk":14913.528,"ecaS":0.01716,"ecaE":0.02105,"eerS":4e-05,"eerE":4e-05,"ptsS":0.00228,"ptsE":0.00228,"tdcS":2.1174,"tdcE":2.1174},{"start":"2024-04-02","end":"2024-05-02","days":30,"bill":1241.14,"kwh":11538.512,"kw":49.104,"fackw":82.824,"offpk":10503.12,"ecaS":0.02105,"ecaE":0.01999,"eerS":4e-05,"eerE":4e-05,"ptsS":0.00228,"ptsE":0.00228,"tdcS":2.1174,"tdcE":2.41768},{"start":"2024-05-02","end":"2024-06-03","days":32,"bill":1275.89,"kwh":11674.048,"kw":37.8,"fackw":82.824,"offpk":10487.328,"ecaS":0.01999,"ecaE":0.02001,"eerS":4e-05,"eerE":4e-05,"ptsS":0.00228,"ptsE":0.00228,"tdcS":2.41768,"tdcE":2.41768},{"start":"2024-06-03","end":"2024-07-02","days":29,"bill":2273.22,"kwh":14868.624,"kw":51.912,"fackw":82.824,"offpk":12950.304,"ecaS":0.02001,"ecaE":0.02206,"eerS":4e-05,"eerE":4e-05,"ptsS":0.00228,"ptsE":0.00228,"tdcS":2.41768,"tdcE":2.41768},{"start":"2024-07-02","end":"2024-08-01","days":30,"bill":2321.21,"kwh":15181.88,"kw":54.192,"fackw":82.824,"offpk":13220.852,"ecaS":0.02206,"ecaE":0.02193,"eerS":4e-05,"eerE":4e-05,"ptsS":0.00228,"ptsE":0.00228,"tdcS":2.41768,"tdcE":2.41768},{"start":"2023-08-03","end":"2023-09-04","days":32,"bill":2260.92,"kwh":17019.096,"kw":51.096,"fackw":82.608,"offpk":15317.186400000002,"ecaS":0.01404,"ecaE":0.01502,"eerS":4e-05,"eerE":4e-05,"ptsS":0.00172,"ptsE":0.00172,"tdcS":2.1174,"tdcE":2.1174},{"start":"2023-09-04","end":"2023-10-03","days":29,"bill":1686.79,"kwh":13984.792,"kw":46.608,"fackw":82.608,"offpk":12586.3128,"ecaS":0.01502,"ecaE":0.00918,"eerS":4e-05,"eerE":4e-05,"ptsS":0.00172,"ptsE":0.00172,"tdcS":2.1174,"tdcE":2.1174},{"start":"2023-10-03","end":"2023-11-01","days":29,"bill":1547.87,"kwh":14398.728,"kw":53.928,"fackw":82.608,"offpk":12958.8552,"ecaS":0.00918,"ecaE":0.00835,"eerS":4e-05,"eerE":4e-05,"ptsS":0.00172,"ptsE":0.00172,"tdcS":2.1174,"tdcE":2.1174},{"start":"2023-11-01","end":"2023-12-04","days":33,"bill":1763.09,"kwh":19435.464,"kw":61.104,"fackw":82.608,"offpk":17491.9176,"ecaS":0.00835,"ecaE":0.00754,"eerS":4e-05,"eerE":4e-05,"ptsS":0.00172,"ptsE":0.00172,"tdcS":2.1174,"tdcE":2.1174},{"start":"2023-12-04","end":"2024-01-04","days":31,"bill":1758.98,"kwh":22471.136,"kw":59.712,"fackw":82.608,"offpk":20224.022399999998,"ecaS":0.00754,"ecaE":0.01677,"eerS":4e-05,"eerE":4e-05,"ptsS":0.00172,"ptsE":0.00172,"tdcS":2.1174,"tdcE":2.1174}],"rates":{"cust":48.9,"fac":2.854,"nmDemS":9.831,"nmDemW":1.327,"demS":3.995,"demW":2.776,"onS":0.10304,"onW":0.03723,"offS":0.05734,"offW":0.03266,"t1S":0.08551,"t1W":0.04515,"t2S":0.05362,"t2W":0.02734,"t3S":0.05425,"t3W":0.02377,"opS":0.03,"opW":0.03,"ren":377.4,"ffDec":0,"eca":18813.204},"capFactor":[0.15,0.2,0.25,0.3,0.35,0.45,0.45,0.45,0.4,0.35,0.25,0.2],"helioscope":[8995,9972,12436,13663,17115,17595,17494,16258,14113,12341,9096,7063],"AF":[17.25,23,28.75,34.5,40.25,51.75,51.75,51.75,46,40.25,28.75,23],"AG":[8995,9972,12436,13663,17115,17595,17494,16258,14113,12341,9096,7063],"AGtot":156141,"AH":[22.5,30,37.5,45,52.5,67.5,67.5,67.5,60,52.5,37.5,30],"AI":[11732.608696,13006.956522,16220.869565,17821.304348,22323.913043,22950,22818.26087,21206.086957,18408.26087,16096.956522,11864.347826,9212.608696],"blocks":{"D":[{"E":31496.208,"F":3225.588,"G":120.09,"H":28270.62,"I":923.32,"J":0,"K":0,"L":48.9,"M":109.91,"N":236.38,"O":1043.41,"P":377.4,"Q":211.75,"R":1.26,"S":56.45,"T":175.37,"U":0,"V":0,"W":2260.83,"C":82.824,"D":82.824},{"E":23121.528,"F":2076.528,"G":77.31,"H":21045,"I":687.33,"J":0,"K":0,"L":48.9,"M":85.19,"N":236.38,"O":764.64,"P":377.4,"Q":70.33,"R":0.93,"S":52.72,"T":135.94,"U":0,"V":0,"W":1772.43,"C":64.2,"D":82.824},{"E":16359.76,"F":1446.232,"G":53.84,"H":14913.528,"I":487.08,"J":0,"K":0,"L":48.9,"M":70.54,"N":236.38,"O":540.92,"P":377.4,"Q":0,"R":0.66,"S":37.3,"T":112.56,"U":0,"V":0,"W":1424.66,"C":53.16,"D":82.824},{"E":11538.512,"F":1035.392,"G":38.55,"H":10503.12,"I":343.03,"J":0,"K":0,"L":48.9,"M":65.16,"N":236.38,"O":381.58,"P":377.4,"Q":0,"R":0.46,"S":26.31,"T":104.95,"U":0,"V":0,"W":1241.14,"C":49.104,"D":82.824},{"E":11674.048,"F":1186.72,"G":51.5,"H":10487.328,"I":366.79,"J":0,"K":0,"L":48.9,"M":80.3,"N":236.38,"O":418.29,"P":377.4,"Q":0,"R":0.46,"S":26.62,"T":91.39,"U":0,"V":0,"W":1279.74,"C":37.8,"D":82.824},{"E":14868.624,"F":1918.32,"G":197.66,"H":12950.304,"I":742.57,"J":0,"K":0,"L":48.9,"M":510.35,"N":236.38,"O":940.23,"P":377.4,"Q":0,"R":0.59,"S":33.9,"T":125.51,"U":0,"V":0,"W":2273.26,"C":51.912,"D":82.824},{"E":15181.88,"F":1961.028,"G":202.06,"H":13220.852,"I":758.08,"J":0,"K":0,"L":48.9,"M":532.76,"N":236.38,"O":960.14,"P":377.4,"Q":0,"R":0.61,"S":34.61,"T":131.02,"U":0,"V":0,"W":2321.82,"C":54.192,"D":82.824},{"E":17019.096,"F":1701.9096,"G":175.36,"H":15317.1864,"I":878.29,"J":0,"K":0,"L":48.9,"M":502.32,"N":235.76,"O":1053.65,"P":377.4,"Q":0,"R":0.69,"S":29.27,"T":108.19,"U":0,"V":0,"W":2356.18,"C":51.096,"D":82.608},{"E":13984.792,"F":1398.4792,"G":134.58,"H":12586.3128,"I":689.56,"J":0,"K":0,"L":48.9,"M":417.2,"N":235.76,"O":824.14,"P":377.4,"Q":0,"R":0.56,"S":24.05,"T":98.69,"U":0,"V":0,"W":2026.7,"C":46.608,"D":82.608},{"E":14398.728,"F":1439.8728,"G":53.61,"H":12958.8552,"I":423.24,"J":0,"K":0,"L":48.9,"M":71.56,"N":235.76,"O":476.85,"P":377.4,"Q":0,"R":0.58,"S":24.77,"T":114.19,"U":0,"V":0,"W":1350.01,"C":53.928,"D":82.608},{"E":19435.464,"F":1943.5464,"G":72.36,"H":17491.9176,"I":571.29,"J":0,"K":0,"L":48.9,"M":81.09,"N":235.76,"O":643.65,"P":377.4,"Q":5.14,"R":0.77,"S":33.43,"T":129.38,"U":0,"V":0,"W":1555.52,"C":61.104,"D":82.608},{"E":22471.136,"F":2247.1136,"G":83.66,"H":20224.0224,"I":660.52,"J":0,"K":0,"L":48.9,"M":79.24,"N":235.76,"O":744.18,"P":377.4,"Q":31.94,"R":0.9,"S":38.65,"T":126.43,"U":0,"V":0,"W":1683.4,"C":59.712,"D":82.608}],"E":[{"E":31496.208,"F":3225.588,"G":120.09,"H":28270.62,"I":923.32,"J":0,"K":0,"L":48.9,"M":109.91,"N":236.38,"O":1043.41,"P":377.4,"Q":211.75,"R":1.26,"S":56.45,"T":175.37,"U":0,"V":0,"W":2260.83,"C":82.824,"D":82.824},{"E":23121.528,"F":2076.528,"G":77.31,"H":21045,"I":687.33,"J":0,"K":0,"L":48.9,"M":85.19,"N":236.38,"O":764.64,"P":377.4,"Q":70.33,"R":0.93,"S":52.72,"T":135.94,"U":0,"V":0,"W":1772.43,"C":64.2,"D":82.824},{"E":16359.76,"F":1446.232,"G":53.84,"H":14913.528,"I":487.08,"J":0,"K":0,"L":48.9,"M":70.54,"N":236.38,"O":540.92,"P":377.4,"Q":0,"R":0.66,"S":37.3,"T":112.56,"U":0,"V":0,"W":1424.66,"C":53.16,"D":82.824},{"E":11538.512,"F":1035.392,"G":38.55,"H":10503.12,"I":343.03,"J":0,"K":0,"L":48.9,"M":65.16,"N":236.38,"O":381.58,"P":377.4,"Q":0,"R":0.46,"S":26.31,"T":104.95,"U":0,"V":0,"W":1241.14,"C":49.104,"D":82.824},{"E":11674.048,"F":1186.72,"G":51.5,"H":10487.328,"I":366.79,"J":0,"K":0,"L":48.9,"M":80.3,"N":236.38,"O":418.29,"P":377.4,"Q":0,"R":0.46,"S":26.62,"T":91.39,"U":0,"V":0,"W":1279.74,"C":37.8,"D":82.824},{"E":14868.624,"F":1918.32,"G":197.66,"H":12950.304,"I":742.57,"J":0,"K":0,"L":48.9,"M":510.35,"N":236.38,"O":940.23,"P":377.4,"Q":0,"R":0.59,"S":33.9,"T":125.51,"U":0,"V":0,"W":2273.26,"C":51.912,"D":82.824},{"E":15181.88,"F":1961.028,"G":202.06,"H":13220.852,"I":758.08,"J":0,"K":0,"L":48.9,"M":532.76,"N":236.38,"O":960.14,"P":377.4,"Q":0,"R":0.61,"S":34.61,"T":131.02,"U":0,"V":0,"W":2321.82,"C":54.192,"D":82.824},{"E":17019.096,"F":1701.9096,"G":175.36,"H":15317.1864,"I":878.29,"J":0,"K":0,"L":48.9,"M":502.32,"N":235.76,"O":1053.65,"P":377.4,"Q":0,"R":0.69,"S":29.27,"T":108.19,"U":0,"V":0,"W":2356.18,"C":51.096,"D":82.608},{"E":13984.792,"F":1398.4792,"G":134.58,"H":12586.3128,"I":689.56,"J":0,"K":0,"L":48.9,"M":417.2,"N":235.76,"O":824.14,"P":377.4,"Q":0,"R":0.56,"S":24.05,"T":98.69,"U":0,"V":0,"W":2026.7,"C":46.608,"D":82.608},{"E":14398.728,"F":1439.8728,"G":53.61,"H":12958.8552,"I":423.24,"J":0,"K":0,"L":48.9,"M":71.56,"N":235.76,"O":476.85,"P":377.4,"Q":0,"R":0.58,"S":24.77,"T":114.19,"U":0,"V":0,"W":1350.01,"C":53.928,"D":82.608},{"E":19435.464,"F":1943.5464,"G":72.36,"H":17491.9176,"I":571.29,"J":0,"K":0,"L":48.9,"M":81.09,"N":235.76,"O":643.65,"P":377.4,"Q":5.14,"R":0.77,"S":33.43,"T":129.38,"U":0,"V":0,"W":1555.52,"C":61.104,"D":82.608},{"E":22471.136,"F":2247.1136,"G":83.66,"H":20224.0224,"I":660.52,"J":0,"K":0,"L":48.9,"M":79.24,"N":235.76,"O":744.18,"P":377.4,"Q":31.94,"R":0.9,"S":38.65,"T":126.43,"U":0,"V":0,"W":1683.4,"C":59.712,"D":82.608}],"F":[{"E":22501.208,"F":11803.32,"G":532.92,"H":10697.888,"I":292.48,"J":0,"K":0,"L":0,"M":182.03,"N":187.15,"O":825.4,"P":0,"Q":375.67,"R":0.9,"S":40.33,"T":138.85,"U":0,"V":0,"W":1750.33,"C":65.574,"D":65.574},{"E":13149.528,"F":7416,"G":334.83,"H":5733.528,"I":156.75,"J":0,"K":0,"L":0,"M":114.37,"N":170.74,"O":491.58,"P":0,"Q":214.65,"R":0.52,"S":29.98,"T":87.23,"U":0,"V":0,"W":1109.07,"C":41.2,"D":59.824},{"E":3923.76,"F":3923.76,"G":177.16,"H":0,"I":0,"J":0,"K":0,"L":0,"M":67.76,"N":154.33,"O":177.16,"P":0,"Q":68.39,"R":0.16,"S":8.95,"T":51.68,"U":0,"V":0,"W":528.43,"C":24.41,"D":54.074},{"E":0,"F":0,"G":0,"H":0,"I":0,"J":0,"K":0,"L":48.9,"M":40.54,"N":137.92,"O":0,"P":0,"Q":0,"R":0,"S":0,"T":31.21,"U":63.73464,"V":0,"W":194.83536,"C":14.604,"D":48.324},{"E":0,"F":0,"G":0,"H":0,"I":0,"J":0,"K":0,"L":48.9,"M":11.55,"N":121.51,"O":0,"P":0,"Q":0,"R":0,"S":0,"T":0,"U":163.22856,"V":0,"W":18.73144,"C":0,"D":42.574},{"E":0,"F":0,"G":0,"H":0,"I":0,"J":0,"K":0,"L":48.9,"M":15.96,"N":88.69,"O":0,"P":0,"Q":0,"R":0,"S":0,"T":0.39,"U":81.79128,"V":0,"W":72.14872,"C":0.162,"D":31.074},{"E":0,"F":0,"G":0,"H":0,"I":0,"J":0,"K":0,"L":48.9,"M":15.96,"N":88.69,"O":0,"P":0,"Q":0,"R":0,"S":0,"T":5.91,"U":69.3636,"V":0,"W":90.0964,"C":2.442,"D":31.074},{"E":761.096,"F":761.096,"G":65.08,"H":0,"I":0,"J":0,"K":0,"L":48.9,"M":15.96,"N":88.07,"O":65.08,"P":0,"Q":10.78,"R":0.03,"S":1.31,"T":0,"U":0,"V":0,"W":230.13,"C":0,"D":30.858},{"E":0,"F":0,"G":0,"H":0,"I":0,"J":0,"K":0,"L":48.9,"M":15.46,"N":104.48,"O":0,"P":0,"Q":0,"R":0,"S":0,"T":1.28,"U":3.84624,"V":0,"W":166.27376,"C":0.608,"D":36.608},{"E":2057.728,"F":2057.728,"G":92.91,"H":0,"I":0,"J":0,"K":0,"L":48.9,"M":37.97,"N":120.89,"O":92.91,"P":0,"Q":18.83,"R":0.08,"S":3.54,"T":28.96,"U":0,"V":0,"W":352.08,"C":13.678,"D":42.358},{"E":10339.464,"F":5823.72,"G":262.94,"H":4515.744,"I":123.46,"J":0,"K":0,"L":0,"M":89.81,"N":153.71,"O":386.4,"P":0,"Q":85.32,"R":0.41,"S":17.78,"T":68.5,"U":0,"V":0,"W":801.93,"C":32.354,"D":53.858},{"E":15408.136,"F":6608.16,"G":298.36,"H":6608.16,"I":180.67,"J":2191.816,"K":52.1,"L":0,"M":101.91,"N":170.12,"O":531.13,"P":0,"Q":134.53,"R":0.62,"S":26.5,"T":77.73,"U":0,"V":0,"W":1042.54,"C":36.712,"D":59.608}],"G":[{"E":22501.208,"F":2304.3925,"G":85.79,"H":20196.8155,"I":659.63,"J":0,"K":0,"L":0,"M":87.02,"N":187.15,"O":745.42,"P":377.4,"Q":61.57,"R":0.9,"S":40.33,"T":138.85,"U":0,"V":0,"W":1638.64,"C":65.574,"D":65.574},{"E":13149.528,"F":1180.9498,"G":43.97,"H":11968.5782,"I":390.89,"J":0,"K":0,"L":0,"M":54.67,"N":170.74,"O":434.86,"P":377.4,"Q":0,"R":0.52,"S":29.98,"T":87.23,"U":0,"V":0,"W":1155.4,"C":41.2,"D":59.824},{"E":3923.76,"F":346.8674,"G":12.91,"H":3576.8926,"I":116.82,"J":0,"K":0,"L":0,"M":32.39,"N":154.33,"O":129.73,"P":377.4,"Q":0,"R":0.16,"S":8.95,"T":51.68,"U":0,"V":0,"W":754.64,"C":24.41,"D":54.074},{"E":0,"F":0,"G":0,"H":0,"I":0,"J":0,"K":0,"L":48.9,"M":19.38,"N":137.92,"O":0,"P":377.4,"Q":0,"R":0,"S":0,"T":31.21,"U":0,"V":0,"W":614.81,"C":14.604,"D":48.324},{"E":0,"F":0,"G":0,"H":0,"I":0,"J":0,"K":0,"L":48.9,"M":8.48,"N":121.51,"O":0,"P":377.4,"Q":0,"R":0,"S":0,"T":0,"U":0,"V":0,"W":556.29,"C":0,"D":42.574},{"E":0,"F":0,"G":0,"H":0,"I":0,"J":0,"K":0,"L":48.9,"M":39.27,"N":88.69,"O":0,"P":377.4,"Q":0,"R":0,"S":0,"T":0.39,"U":0,"V":0,"W":554.65,"C":0.162,"D":31.074},{"E":0,"F":0,"G":0,"H":0,"I":0,"J":0,"K":0,"L":48.9,"M":39.27,"N":88.69,"O":0,"P":377.4,"Q":0,"R":0,"S":0,"T":5.91,"U":0,"V":0,"W":560.17,"C":2.442,"D":31.074},{"E":761.096,"F":76.1096,"G":7.84,"H":684.9864,"I":39.28,"J":0,"K":0,"L":48.9,"M":39.27,"N":88.07,"O":47.12,"P":377.4,"Q":0,"R":0.03,"S":1.31,"T":0,"U":0,"V":0,"W":602.1,"C":0,"D":30.858},{"E":0,"F":0,"G":0,"H":0,"I":0,"J":0,"K":0,"L":48.9,"M":35.76,"N":104.48,"O":0,"P":377.4,"Q":0,"R":0,"S":0,"T":1.28,"U":0,"V":0,"W":567.82,"C":0.608,"D":36.608},{"E":2057.728,"F":205.7728,"G":7.66,"H":1851.9552,"I":60.48,"J":0,"K":0,"L":48.9,"M":18.15,"N":120.89,"O":68.14,"P":377.4,"Q":0,"R":0.08,"S":3.54,"T":28.96,"U":0,"V":0,"W":666.06,"C":13.678,"D":42.358},{"E":10339.464,"F":1033.9464,"G":38.49,"H":9305.5176,"I":303.92,"J":0,"K":0,"L":0,"M":42.93,"N":153.71,"O":342.41,"P":377.4,"Q":0,"R":0.41,"S":17.78,"T":68.5,"U":0,"V":0,"W":1003.14,"C":32.354,"D":53.858},{"E":15408.136,"F":1540.8136,"G":57.36,"H":13867.3224,"I":452.91,"J":0,"K":0,"L":0,"M":48.72,"N":170.12,"O":510.27,"P":377.4,"Q":0,"R":0.62,"S":26.5,"T":77.73,"U":0,"V":0,"W":1211.36,"C":36.712,"D":59.608}]},"totals":{"D":{"E":211549.776,"F":21580.7296,"G":1260.58,"H":189969.0464,"I":7531.1,"J":0,"K":0,"L":586.8,"M":2605.62,"N":2833.46,"O":8791.68,"P":4528.8,"Q":319.16,"R":8.47,"S":418.08,"T":1453.62,"U":0,"V":0,"W":21545.69,"C":665.64,"D":992.808},"E":{"E":211549.776,"F":21580.7296,"G":1260.58,"H":189969.0464,"I":7531.1,"J":0,"K":0,"L":586.8,"M":2605.62,"N":2833.46,"O":8791.68,"P":4528.8,"Q":319.16,"R":8.47,"S":418.08,"T":1453.62,"U":0,"V":0,"W":21545.69,"C":665.64,"D":992.808},"F":{"E":68140.92,"F":38393.784,"G":1764.2,"H":27555.32,"I":753.36,"J":2191.816,"K":52.1,"L":342.3,"M":709.28,"N":1586.3,"O":2569.66,"P":0,"Q":908.17,"R":2.72,"S":128.39,"T":491.74,"U":381.96432,"V":0,"W":6356.59568,"C":231.744,"D":555.808},"G":{"E":68140.92,"F":6688.8521,"G":254.02,"H":61452.0679,"I":2023.93,"J":0,"K":0,"L":342.3,"M":465.31,"N":1586.3,"O":2277.95,"P":4528.8,"Q":61.57,"R":2.72,"S":128.39,"T":491.74,"U":0,"V":0,"W":9885.08,"C":231.744,"D":555.808}},"summary":{"C2":2.5,"C3":0.3,"D5":"x","E5":null,"F5":115,"I5":211549.77599999998,"J5":156141,"K5":21545.690000000002,"O5":16150.97432,"P5":287500,"Q5":201250,"R5":17.800783674331296,"S5":12.460548572031907,"D8":287.5,"E8":5175,"G5":18813.204,"M5":211549.77599999998,"N5":21861.54}};

// ── Part 1: production, array kW, cost, tax credit, payback (the real functions cut out of app/calculators.js) ──
const cut = (rel, a, b) => {
  const t = fs.readFileSync(path.join(root, rel), 'utf8');
  const i = t.indexOf(a);
  return t.slice(i, t.indexOf(b, i));
};
const sb = { Math, Date, parseFloat, console };
vm.createContext(sb);
vm.runInContext(fs.readFileSync(path.join(root, 'computations/cost-lines.js'), 'utf8'), sb);
vm.runInContext(cut('app/calculators.js', 'function solarMonthlyProduction', 'function solarAddAsMeasure'), sb);
const sum = (a) => a.reduce((x, y) => x + y, 0);

// LPW!AG4:AG15 = AD!F3:F14 x (Summary!F5 / 115): the 115 kW case (Summary!F5 = 115)
const arr115 = { kw: WB.summary.F5, simKw: 115, production: WB.helioscope };
const prod115 = sb.solarMonthlyProduction({ solarArrays: [arr115] });
ok(prod115.every((v, i) => near(v, WB.AG[i], 0.0001)), 'production of the 115 kW array equals LPW!AG4:AG15');
ok(near(sum(prod115), WB.AGtot, 0.0001), 'annual production equals LPW!AG16 (' + WB.AGtot + ' kWh)');
// LPW!AI4:AI15 = AD!F3:F14 x (150 / 115): the 150 kW case
const prod150 = sb.solarMonthlyProduction({ solarArrays: [{ kw: 150, simKw: 115, production: WB.helioscope }] });
ok(prod150.every((v, i) => near(v, WB.AI[i], 0.0001)), 'production of a 150 kW array (run for 115 kW) equals LPW!AI4:AI15');
// two arrays add up
const two = sb.solarMonthlyProduction({ solarArrays: [arr115, { kw: 115, simKw: 115, production: WB.helioscope }] });
ok(two.every((v, i) => near(v, 2 * WB.AG[i], 0.0001)), 'two arrays add up month by month');
// an array with no run size is not scaled
const plain = sb.solarMonthlyProduction({ solarArrays: [{ kw: 150, production: WB.helioscope }] });
ok(plain.every((v, i) => v === WB.helioscope[i]), 'an array without a simulated size is not scaled');
// manual production row (no arrays) is unchanged
ok(sb.solarMonthlyProduction({ solarCalc: { production: WB.helioscope } }).every((v, i) => v === WB.helioscope[i]), 'manual production row is unchanged');

// Add as Measure / Apply to Measure kWh: one size for cost and kWh (Summary!P5 and the net metering table use the first 150 kW)
{
  const proj = { solarArrays: [{ kw: 200, simKw: 200, production: WB.helioscope }] };
  const nm = sb.solarMeasureKwh(proj, { arrayKw: 200, interconnect: 'nm', netMeterMax: 150 });
  const btm = sb.solarMeasureKwh(proj, { arrayKw: 200, interconnect: 'btm', netMeterMax: 150 });
  const costNm = sb.measureCostTotals({ costLines: sb.solarCostLines(sb.solarCostSizeKw(200, 'nm', 150), 2.5, 30) }, 0);
  ok(nm.every((v, i) => v === Math.round((WB.helioscope[i] * 150) / 200)), '200 kW under net metering: measure kWh = production x 150/200');
  ok(costNm.gross === 150 * 2.5 * 1000, '200 kW under net metering: cost is 150 kW');
  ok(btm.every((v, i) => v === Math.round(WB.helioscope[i])), '200 kW behind the meter: full production');
}
// Cost, tax credit, net cost: Summary!P5 = F5 x C2 x 1000, Q5 = P5 x (1 - C3); the payback formula of R5 and S5
const lines = sb.solarCostLines(WB.summary.F5, WB.summary.C2, WB.summary.C3 * 100);
const totals = sb.measureCostTotals({ costLines: lines }, 0);
ok(near(totals.gross, WB.summary.P5, 0.001), 'system cost equals Summary!P5 (' + WB.summary.P5 + ')');
ok(near(totals.incentive, WB.summary.P5 - WB.summary.Q5, 0.001), 'tax credit equals Summary!P5 - Summary!Q5');
ok(near(totals.gross - totals.incentive, WB.summary.Q5, 0.001), 'cost with tax credit equals Summary!Q5 (' + WB.summary.Q5 + ')');
// Payback with the workbook savings (Summary!O5): same divide as R5 (no credit) and S5 (with credit)
ok(near(sb.simplePayback(totals.gross, 0, WB.summary.O5).years, WB.summary.R5, 1e-9), 'payback without credit equals Summary!R5');
ok(near(sb.simplePayback(totals.gross, totals.incentive, WB.summary.O5).years, WB.summary.S5, 1e-9), 'payback with credit equals Summary!S5');

// ── Part 2: the Solar page in headless Chromium (the real _scDoCalc), baseline and bill columns ──
const { launchBrowser } = require('./launch-browser.js');
const SITE = 'file:///' + root.split(String.fromCharCode(92)).join('/') + '/energy-department.html';
const PID = 999777;

(async () => {
  const B = WB.baseline;
  const col = (k) => B.map((b) => b[k]);
  const context = await launchBrowser('solarwb', { viewport: { width: 1600, height: 900 } });
  try {
    const page = await context.newPage();
    const seed = {
      en_projects: [
        {
          id: PID, name: 'SYNTH SOLAR', client: 'Synth', customerId: 'cust_' + PID, status: 'active',
          scope: { buildingIds: [], meterExcludeIds: [] }, savingsData: { measures: [] },
          solarArrays: [{ id: 'a1', name: 'Array 1', kw: WB.summary.F5, simKw: 115, production: WB.helioscope, capFactor: WB.capFactor, source: 'helioscope' }],
          solarCalc: {
            rateScheduleName: '2MGAEW', arrayKw: WB.summary.F5, costPerWatt: WB.summary.C2, taxCredit: WB.summary.C3 * 100, netMeterMax: 150, savingsPct: 0,
            ecaThreshold: WB.rates.eca, summerChange: '5/31', winterChange: '9/30',
            blOverrides: {
              startDate: col('start'), endDate: col('end'), billAmt: col('bill'), kwh: col('kwh'), kw: col('kw'), fackw: col('fackw'), offpk: col('offpk'),
              ecaStart: col('ecaS'), ecaEnd: col('ecaE'), eerStart: col('eerS'), eerEnd: col('eerE'), ptsStart: col('ptsS'), ptsEnd: col('ptsE'), tdcStart: col('tdcS'), tdcEnd: col('tdcE'),
            },
          },
        },
      ],
      en_customers: [{ id: 'cust_' + PID, name: 'Synth Customer' }],
      ch_settings: { showQuickStart: false }, ch_theme: 'dark', ch_activeView: 'projects',
      ch_user: { name: 'Demo User', email: 'demo@example.com', initials: 'DU', isReal: false },
    };
    await context.addInitScript((d) => {
      if (!window.localStorage.getItem('__seeded')) {
        for (const k in d) window.localStorage.setItem(k, JSON.stringify(d[k]));
        window.localStorage.setItem('__seeded', '1');
      }
    }, seed);
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(SITE);
    await page.waitForTimeout(2500);

    // One run of the real page: workbook rate card (LPW!T4:V19, Y3), the minimum billing demand `floor`, the Interconnection choice.
    const runPage = (floor, interconnect, arrayKw) =>
      page.evaluate(
        ([pid, rt, fl, ic, kw]) => {
          let holder = document.getElementById('ptab-savings');
          if (!holder) {
            holder = document.createElement('div');
            holder.id = 'ptab-savings';
            document.body.appendChild(holder);
          }
          _calcTemplateContext = { projId: pid, returnTo: 'ptab' };
          openSolarCalc(pid);
          const set = (id, v) => {
            document.getElementById(id).value = v;
          };
          set('sc-minDemandKw', fl); set('sc-interconnect', ic); if (kw) set('sc-arrayKw', kw);
          // franchise fee off (LPW!X5 = 0); demand rows: LPW row 9 (T9/V9) is the nmDemand fields, row 10 (T10/V10) the demand fields
          set('sc-custCharge', rt.cust); set('sc-franchiseFeeDecimal', 0); set('sc-franchisePct', 0); set('sc-facRate', rt.fac);
          set('sc-nmDemandSum', rt.nmDemS); set('sc-nmDemandWin', rt.nmDemW); set('sc-demandSum', rt.demS); set('sc-demandWin', rt.demW);
          set('sc-onPeakSum', rt.onS); set('sc-onPeakWin', rt.onW); set('sc-offPeakSum', rt.offS); set('sc-offPeakWin', rt.offW);
          set('sc-tier1Sum', rt.t1S); set('sc-tier1Win', rt.t1W); set('sc-tier2Sum', rt.t2S); set('sc-tier2Win', rt.t2W); set('sc-tier3Sum', rt.t3S); set('sc-tier3Win', rt.t3W);
          set('sc-overProdSum', rt.opS); set('sc-overProdWin', rt.opW);
          set('sc-ecaRate', 0); set('sc-eerRate', 0); set('sc-ptsRate', 0); set('sc-tdcRate', 0); set('sc-renewPart', rt.ren); set('sc-newRenewPart', rt.ren);
          _scDoCalc(pid);
          const tables = [...document.querySelectorAll('#sc-results table.dtbl')].map((t) => [...t.querySelectorAll('tbody tr')].map((tr) => [...tr.children].map((td) => td.textContent.trim())));
          const kpis = [...document.querySelectorAll('#sc-summary .card')].map((c) => c.innerText.split('\n').map((s) => s.trim()).filter(Boolean));
          const arrKw = [...document.querySelectorAll('.sc-arr-arraykw')].map((td) => td.textContent.trim());
          const scaledKwh = [...document.querySelectorAll('.sc-arr-scaledkwh')].map((td) => td.textContent.trim());
          return { tables, kpis, arrKw, scaledKwh };
        },
        [PID, WB.rates, floor, interconnect, arrayKw],
      );
    const num = (s) => {
      if (s === '' || s == null) return 0;
      const n = parseFloat(String(s).replace(/[^0-9.]/g, ''));
      return /-/.test(s) ? -n : n;
    };
    const kpiOf = (R, label) => {
      const k = R.kpis.find((x) => x[0].toLowerCase() === label.toLowerCase());
      return k ? num(k[1]) : NaN;
    };
    const WB_FLOOR = 3.995; // LPW!T10, the rate cell the workbook uses as the minimum kW (see list at the bottom)
    const RA = await runPage(WB_FLOOR, 'nm'); // A: the workbook's floor, to compare demand cell by cell
    const RB = await runPage(25, 'nm'); // B: the site default floor (25 kW)
    ok(errors.length === 0, 'no page errors: ' + errors.join(' | '));

    // Production, array size, cost, credit, net cost cards
    ok(Math.abs(kpiOf(RB, 'Production') - Math.round(WB.AGtot)) < 1, 'page production card equals LPW!AG16');
    ok(kpiOf(RB, 'Array') === WB.summary.F5, 'page array size card equals Summary!F5');
    ok(kpiOf(RB, 'System Cost') === WB.summary.P5, 'page system cost card equals Summary!P5');
    ok(kpiOf(RB, 'Tax Credit') === WB.summary.P5 - WB.summary.Q5, 'page tax credit card equals Summary!P5 - Q5');
    ok(kpiOf(RB, 'After Credit') === WB.summary.Q5, 'page after-credit card equals Summary!Q5');
    ok(RB.arrKw.every((t, i) => near(num(t), WB.AF[i], 0.06)), 'Array kW row equals LPW!AF4:AF15');
    ok(RB.scaledKwh.every((t, i) => Math.abs(num(t) - WB.AG[i]) <= 0.5), 'Scaled kWh row equals LPW!AG4:AG15');

    // Page columns. Standard tables (existing, before solar, behind the meter): 1 actual kW, 3 kWh, 4 on-peak kWh, 5 on-peak $, 6 off-peak kWh,
    // 7 off-peak $, 8 customer, 9 demand, 10 facilities, 11 consumption, 12 renewable, 13 ECA, 14 EER, 15 PTS, 16 TDC, 17 over-production credit,
    // 18 franchise, 19 total. Net-metering table: 4 tier 1 kWh, 5 tier 1 $, 6 tier 2 kWh, 7 tier 2 $, 8 tier 3 kWh, 9 tier 3 $, 10 customer,
    // 11 demand, 12 facilities, 13 consumption, 14 ECA, 15 EER, 16 PTS, 17 TDC, 18 over-production credit, 19 franchise, 20 total (no renewable column).
    const STD = { 1: 'C', 3: 'E', 4: 'F', 5: 'G', 6: 'H', 7: 'I', 9: 'M', 10: 'N', 11: 'O', 12: 'P', 13: 'Q', 14: 'R', 15: 'S', 16: 'T', 18: 'V' };
    const NM = { 1: 'C', 3: 'E', 4: 'F', 5: 'G', 6: 'H', 7: 'I', 8: 'J', 9: 'K', 11: 'M', 12: 'N', 13: 'O', 15: 'R', 16: 'S', 17: 'T', 18: 'U', 19: 'V' };
    const KWH = { E: 1, F: 1, H: 1, J: 1 }; // columns shown rounded to whole kWh
    const cmp = (name, tbl, map, wbRows, wbTot, skip) => {
      for (const [si, wc] of Object.entries(map)) {
        if (skip && skip.includes(wc)) continue;
        const tol = KWH[wc] ? 0.5 : wc === 'C' ? 0.05 : 0.011;
        let bad = '';
        for (let m = 0; m < 12; m++) {
          const s = Math.abs(num(tbl[m][si]));
          const w = Math.abs(wbRows[m][wc] || 0);
          if (Math.abs(s - w) > tol) bad += ' m' + m + ' site ' + s + ' wb ' + w + ';';
        }
        ok(!bad, name + ' column ' + wc + ' (page col ' + si + ') equals the workbook month by month.' + bad);
        if (wc !== 'C') {
          const st = Math.abs(num(tbl[12][si]));
          ok(Math.abs(st - Math.abs(wbTot[wc] || 0)) <= (KWH[wc] ? 6 : 0.03), name + ' column ' + wc + ' total: site ' + st + ' wb ' + wbTot[wc]);
        }
      }
    };
    const [tD, tE, tF, tG] = RA.tables;
    // A: every column of the existing profile (rows 24-35) and before solar (rows 43-54) equals the workbook, demand and total included:
    // the existing profile uses the row-9 demand rate (T9/V9). The 12 workbook totals W24:W35 equal the site totals.
    cmp('existing profile (LPW rows 24-35)', tD, Object.assign({ 19: 'W' }, STD), WB.blocks.D, WB.totals.D);
    cmp('existing before solar (LPW rows 43-54)', tE, Object.assign({ 19: 'W' }, STD), WB.blocks.E, WB.totals.E);
    // Net metering (rows 62-73), demand included (row-10 rate T10/V10, floor 3.995 as the workbook). Customer charge L, ECA Q and total W differ: see below.
    cmp('net metering (LPW rows 62-73)', tF, NM, WB.blocks.F, WB.totals.F);
    // Behind the meter (rows 81-92), demand included (row-9 rate). Customer charge L and total W differ: see below.
    cmp('behind the meter (LPW rows 81-92)', tG, Object.assign({ 17: 'U' }, STD), WB.blocks.G, WB.totals.G);

    // Remaining differences, asserted at the site value. Each has one workbook cause (sheet!cell):
    // 1. Customer charge in net metering and behind the meter: LPW!L62:L73 and L81:L92 = IF(C>24,$U$5,$T$4) and U5 is blank, so the workbook charges 0
    //    above 24 kW (workbook total L74 342.30). The site charges the customer charge T4 (12 x 48.90 = 586.80) every month.
    const wbCust = WB.totals.F.L;
    ok(near(wbCust, 342.3, 0.001), 'workbook LPW!L74 = 342.30 (customer charge only in the months at or below 24 kW)');
    ok(near(num(tF[12][10]), 586.8) && near(num(tG[12][8]), 586.8), 'site customer charge is 12 x 48.90 = 586.80 in net metering and behind the meter');
    // 2. ECA in net metering: LPW!AW62:AW73 = MAX(AP - $AX$60, 0) and AX60 is a blank cell (0), where behind the meter uses $AX$79 (18,813.204).
    //    Workbook LPW!Q74 908.17; the site uses the threshold 18,813.204 as the behind-the-meter table does (61.57).
    ok(near(WB.totals.F.Q, 908.17, 0.01) && near(num(tF[12][14]), 61.57), 'net metering ECA: workbook 908.17 (blank threshold cell AX60), site 61.57');
    // 3. Totals: site total = workbook total + the customer charge difference (+ the ECA difference in net metering), to the cent.
    const custDiff = 586.8 - wbCust;
    ok(near(num(tF[12][20]), WB.totals.F.W + custDiff + (61.57 - WB.totals.F.Q), 0.03), 'net metering total = workbook W74 + customer charge difference + ECA difference');
    ok(near(num(tG[12][19]), WB.totals.G.W + custDiff, 0.03), 'behind the meter total = workbook W93 + customer charge difference');

    // B: default minimum billing demand 25 kW. The workbook uses the rate cell LPW!T10 (3.995, a $/kW rate) as the minimum kW in
    // BP/BV (all three tables); its own hidden sheets name the cell "Min Demand kW" with 25 ('LPW Array 1 - 2MGAEW(2)'!S10:T10).
    // Existing profile: every bill month is above 25 kW, so it does not change. Site values with 25 kW:
    ok(near(num(RB.tables[0][12][19]), WB.totals.D.W) && near(num(RB.tables[0][12][9]), WB.totals.D.M), 'existing profile is the same with the 25 kW floor');
    ok(near(num(RB.tables[2][12][11]), 1164.93, 0.02), 'net metering demand with the 25 kW floor (site value; workbook 709.28 with the 3.995 floor)');
    ok(near(num(RB.tables[3][12][9]), 1347.04, 0.02), 'behind the meter demand with the 25 kW floor (site value; workbook 465.31 with the 3.995 floor)');

    // Savings and payback: the Interconnection choice picks the savings; Summary!R5 and S5 divide the cost by them.
    const nmSav = kpiOf(RB, 'NM Savings'), btmSav = kpiOf(RB, 'BTM Savings');
    const payG = kpiOf(RB, 'Payback (no credit)'), payA = kpiOf(RB, 'Payback (after credit)');
    ok(Math.abs(payG - WB.summary.P5 / nmSav) < 0.06 && Math.abs(payA - WB.summary.Q5 / nmSav) < 0.06, 'net metering payback = cost / net metering savings (Summary!R5, S5 rule): ' + payG + ' / ' + payA);
    const RC = await runPage(25, 'btm');
    ok(Math.abs(kpiOf(RC, 'Payback (no credit)') - WB.summary.P5 / btmSav) < 0.06, 'behind the meter choice divides by the behind-the-meter savings');
    // Net metering cost is capped at Net Metering Max kW (150): a 200 kW array costs 150 kW under net metering, 200 kW behind the meter.
    const RD = await runPage(25, 'nm', 200), RE = await runPage(25, 'btm', 200);
    ok(kpiOf(RD, 'System Cost') === 150 * 2.5 * 1000 && kpiOf(RE, 'System Cost') === 200 * 2.5 * 1000, 'cost: net metering capped at 150 kW, behind the meter full size (Summary!P5)');
    ok(sb.solarCostSizeKw(200, 'nm', 150) === 150 && sb.solarCostSizeKw(200, 'btm', 150) === 200 && sb.solarCostSizeKw(100, 'nm', 150) === 100, 'solarCostSizeKw');
  } finally {
    await context.close();
  }
  console.log(pass + ' passed, ' + failures.length + ' failed');
  failures.forEach((f) => console.log('FAIL: ' + f));
  process.exit(failures.length ? 1 : 0);
})();

/* Workbook errors behind the remaining differences (not copied; the site keeps the correct behavior):
 *  - LPW!L62:L73, L81:L92 customer charge: =IF(C>24,$U$5,$T$4), U5 blank -> 0 above 24 kW.
 *  - LPW!AW62:AW73 net metering ECA threshold: $AX$60, a blank cell -> 0 (behind the meter uses $AX$79 = 18,813.204).
 *  - LPW!BP/BV (all three tables): the rate cell T10 (3.995 $/kW) used as the minimum billing kW, T10 also in winter; hidden sheets: "Min Demand kW" = 25.
 *  - LPW!AD74 counts TDC twice (Y and AA both include T); AA81:AA92 read rows 62-73 instead of 43-54; Summary!M5, N5 read hidden sheet
 *    'LPW Array 1 - 2MGAEW(2)' (N5 21,861.54 vs LPW!W55 21,545.69); sheet title 2MGAEW carries the 2LGSF rates (site presets kept).
 */
