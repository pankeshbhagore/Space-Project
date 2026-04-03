'use strict';
/**
 * Ground Station Network
 * Source: problem spec ground_stations.csv
 * alt_km = Elevation_m / 1000
 */
module.exports = [
  { id:'GS-001', name:'ISTRAC_Bengaluru',      lat: 13.0333, lon:  77.5167, alt_km:0.820, minElev: 5.0 },
  { id:'GS-002', name:'Svalbard_Sat_Station',  lat: 78.2297, lon:  15.4077, alt_km:0.400, minElev: 5.0 },
  { id:'GS-003', name:'Goldstone_Tracking',    lat: 35.4266, lon:-116.8900, alt_km:1.000, minElev:10.0 },
  { id:'GS-004', name:'Punta_Arenas',          lat:-53.1500, lon: -70.9167, alt_km:0.030, minElev: 5.0 },
  { id:'GS-005', name:'IIT_Delhi_Ground_Node', lat: 28.5450, lon:  77.1926, alt_km:0.225, minElev:15.0 },
  { id:'GS-006', name:'McMurdo_Station',       lat:-77.8463, lon: 166.6682, alt_km:0.010, minElev: 5.0 },
];
