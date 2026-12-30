/*
 * Walks across campus that the checks of directions, movement and interiors follow. Written down once, so that they stay
 * the same when the map changes.
 */

/** Open, mostly paved ground 5 m from the walls of each building, on the side of mid-campus. World metres. */
export const BESIDE: Record<string, [x: number, z: number]> = {
  AB: [-52.5, 219.4], AD: [107.8, -26.6], AU: [-313.5, 325.4], BI: [227.6, -172.7], CC: [302.2, -69.2],
  CCIT: [-305.5, -304.5], CD: [-524.6, 177], CDC: [-981.6, 352.4], CHC: [32, 144.9], CHD: [-6.9, 168.9],
  CHE: [-100.4, 155.7], CHF: [-114, 84.2], CHG: [-78.1, 66.8], CR: [-360.8, -128], CSSH: [-309.6, -190.9],
  DC: [-258.5, 264.1], EDC: [149.3, 133.6], EDT: [207.9, 83.3], EEEL: [-28.5, -316.4], ENA: [-141.5, -215.4],
  ENB: [-139.4, -286.8], ENC: [-216.6, -328.3], END: [-261, -293], ENE: [-213.5, -196.4], ENF: [-204.9, -154.6],
  ENG: [-182, -215.8], ES: [-21.9, -244], GL: [-441.1, 223.7], GR: [-796.9, -143.1], GS: [-1023.5, 182],
  HNSC: [16.9, 13.1], HP: [-641.5, 294.5], ICT: [-27.1, -222.4], IH: [-222.8, 164.5], KA: [-376.2, 287.9],
  KNA: [-214.6, 79.4], KNB: [-246.2, -12.7], MF: [-975.5, 186.2], MFH: [59.3, 54.9], MH: [-35.1, -52.7],
  MS: [138.1, -239.5], MSC: [-118.7, -20.7], MT: [21.9, 24.8], MTH: [269.9, 112.8], OL: [-427.9, 288.7],
  OO: [-382.3, 81.8], PF: [76.8, 42.7], PP: [-942.6, 318.4], RC: [-150.1, 144.2], RT: [-90.9, 168.3],
  RU: [-245.3, 315.3], SA: [44.7, -85], SB: [-30, -112.2], SH: [326, 20.7], SS: [118.3, -128.4], ST: [168.1, -146.4],
  SW20: [-177.6, 363.2], SW68: [-371.8, -341], TFDL: [-24.6, 31], TI: [-153.9, -97.1], TRB: [87.7, -264.1],
  VCA: [-786.6, -222.1], VCB: [-811.9, -206.7], VCC: [-816, -247.5], VCD: [-786.4, -251.3], VCE: [-786.3, -290.3],
  VCF: [-834.6, -271.5], VCG: [-786.1, -332.1], YA: [-527.8, 293.5],
};

/** 194 different ways of 540 to 900 m between well-known places. Checks that take long follow the first 60. */
const PAIRS =
  "PF>CCIT BI>CR OO>EDC CR>ST BI>DC STATION>ENA CCIT>AD OO>SS STATION>CHC BI>OO ICT>GL EEEL>EDC CCIT>BI KA>MS SH>TI ST>OO " +
  "DC>ICT STATION>AB MTH>ICT STATION>TI DC>SH EEEL>OO PF>GL KA>ICT SS>KA SH>ENA CCIT>CHC KA>MFH MS>KNA STATION>MSC AD>CR " +
  "BI>RC MTH>KA CCIT>MFH DC>MTH MH>GL DC>SB GL>ES DC>AD STATION>ICT SH>CCIT ENA>KA STATION>KNA MT>GL OO>ES TI>MTH SH>ICT " +
  "STATION>CCIT ST>KA STATION>RC ICT>IH ST>DC HNSC>GL STATION>TFDL BI>KNA MTH>KNB PF>CR STATION>MT MS>DC EEEL>IH " +
  "STATION>MH AB>BI ES>KA AB>ICT CCIT>MT KNA>MTH SH>KNA CR>SS MS>CR ENA>MTH MS>RC AB>CCIT MTH>IH OO>AD CR>MTH GL>ICT " +
  "ENA>DC EDC>OO GL>MTH SH>RC MS>IH KA>TI OO>MS MH>KA OO>MTH DC>BI GL>SA ICT>DC MS>KA ES>AB KA>PF STATION>MFH SB>KA KA>SS " +
  "ES>DC ENA>SH CR>BI ICT>KA CCIT>EDC RC>EEEL IH>ST EEEL>DC ES>OO MTH>EEEL DC>CCIT AD>GL CR>EDC KNB>SH MS>KNB GL>SH SH>DC " +
  "ICT>AB AD>CCIT IH>BI KA>ENA BI>AB IH>EEEL KA>EDC KNB>BI MTH>ENA OO>PF KA>CCIT GL>SS ENA>AB GL>EDC KA>ST GL>CCIT ST>GL " +
  "CR>AD CCIT>SS TI>SH IH>MS ST>CR AB>EEEL CCIT>PF AD>KA CR>PF AD>OO MTH>OO BI>KA MFH>KA DC>ES CHC>CR ST>CCIT DC>SA KA>SA " +
  "MTH>KNA OO>SH EEEL>MTH EDC>CCIT OO>ST ICT>MTH MTH>CR ES>IH GL>MT SS>OO EDC>ENA CHC>GL ES>MTH OO>BI KNB>MTH GL>SB KA>SH " +
  "AB>ES EEEL>GL MTH>DC EEEL>RC BI>CCIT KA>MTH IH>SH EDC>GL SH>KNB GL>MS MFH>GL KA>ES AB>ENA MFH>CCIT MS>OO EEEL>SH " +
  "CCIT>IH DC>ST SS>CR SS>IH DC>EEEL SS>DC KA>AD EEEL>AB TI>GL CCIT>GL EEEL>KA GL>ST SB>GL MTH>TI EDC>EEEL";

export interface Stop { id: string; x: number; z: number; /** Feet height, only where it is above the ground. */ y?: number }

export const WALKS: { from: Stop; to: string }[] = PAIRS.split(" ").map((pair) => {
  const [from, to] = pair.split(">") as [string, string];
  // People leave the station from the middle of its bridge deck, in front of the upper doors.
  if (from === "STATION") return { from: { id: from, x: 423.9, z: -244.5, y: 10 }, to };
  const [x, z] = BESIDE[from]!;
  return { from: { id: from, x, z }, to };
});
