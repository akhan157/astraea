/**
 * A self-authored collegiate-style OpenRocket document (98 mm L1/L2 class
 * layout written by hand for tests; no third-party geometry): nose with a
 * shoulder, payload bay with bulkhead, shock cord and main chute, an avionics
 * coupler with two bulkheads, and a booster with a 54 mm inner-tube motor
 * mount placed by absolute offset, auto-bore centering rings, an engine block
 * and fins placed by absolute offset. The motor is an AeroTech K550W.
 */
export const COLLEGIATE_ORK_XML = `<?xml version="1.0" encoding="utf-8"?>
<openrocket version="1.9" creator="OpenRocket 23.09">
  <rocket>
    <name>Collegiate Test Vehicle</name>
    <subcomponents>
      <stage>
        <name>Sustainer</name>
        <subcomponents>
          <nosecone>
            <name>Nose</name><shape>ogive</shape><length>0.40</length><aftradius>0.0508</aftradius><thickness>0.003</thickness>
            <aftshoulderradius>0.0490</aftshoulderradius><aftshoulderlength>0.10</aftshoulderlength><aftshoulderthickness>0.003</aftshoulderthickness>
            <material type="bulk" density="1850.0">Fiberglass</material>
          </nosecone>
          <bodytube>
            <name>Payload bay</name><length>0.60</length><radius>0.0508</radius><thickness>0.003</thickness>
            <material type="bulk" density="1850.0">Fiberglass</material>
            <subcomponents>
              <bulkhead><name>Payload bulkhead</name><axialoffset method="bottom">-0.02</axialoffset><outerradius>auto</outerradius><length>0.0127</length><material type="bulk" density="630.0">Plywood (birch)</material></bulkhead>
              <shockcord><name>Main shock cord</name><axialoffset method="top">0.25</axialoffset><length>0.05</length><cordlength>6.0</cordlength><material type="line" density="0.018">Tubular nylon (11 mm, 7/16 in)</material></shockcord>
              <parachute><name>Main</name><axialoffset method="top">0.30</axialoffset><length>0.12</length><diameter>2.13</diameter><cd>2.2</cd><overridemass>0.35</overridemass><deployevent>altitude</deployevent><deployaltitude>213</deployaltitude></parachute>
            </subcomponents>
          </bodytube>
          <bodytube>
            <name>Booster</name><length>0.80</length><radius>0.0508</radius><thickness>0.003</thickness>
            <material type="bulk" density="1850.0">Fiberglass</material>
            <subcomponents>
              <tubecoupler><name>Avionics coupler</name><axialoffset method="top">-0.10</axialoffset><outerradius>auto</outerradius><thickness>0.003</thickness><length>0.20</length><material type="bulk" density="1850.0">Fiberglass</material></tubecoupler>
              <innertube><name>54 mm motor mount</name><axialoffset method="absolute">1.30</axialoffset><outerradius>0.0285</outerradius><thickness>0.0015</thickness><length>0.50</length><material type="bulk" density="1850.0">Fiberglass</material>
                <motormount><motor configid="c1"><type>single</type><manufacturer>AeroTech</manufacturer><designation>K550W</designation><delay>14</delay></motor></motormount>
                <subcomponents>
                  <engineblock><name>Thrust ring</name><axialoffset method="top">0.0</axialoffset><outerradius>0.0270</outerradius><thickness>0.003</thickness><length>0.006</length><material type="bulk" density="630.0">Plywood (birch)</material></engineblock>
                </subcomponents>
              </innertube>
              <centeringring><name>Fore CR</name><axialoffset method="absolute">1.30</axialoffset><outerradius>auto</outerradius><innerradius>auto</innerradius><length>0.0127</length><material type="bulk" density="630.0">Plywood (birch)</material></centeringring>
              <centeringring><name>Aft CR</name><axialoffset method="bottom">0.0</axialoffset><outerradius>auto</outerradius><innerradius>auto</innerradius><length>0.0127</length><material type="bulk" density="630.0">Plywood (birch)</material></centeringring>
              <trapezoidfinset><name>Fins</name><fincount>4</fincount><rootchord>0.25</rootchord><tipchord>0.08</tipchord><height>0.12</height><sweeplength>0.15</sweeplength><thickness>0.004</thickness><crosssection>square</crosssection>
                <axialoffset method="absolute">1.55</axialoffset><material type="bulk" density="1850.0">Fiberglass</material></trapezoidfinset>
            </subcomponents>
          </bodytube>
        </subcomponents>
      </stage>
    </subcomponents>
  </rocket>
</openrocket>`;
