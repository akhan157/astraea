# How rocketry teams work, and the order of Studio 3

December 22, 2026. This is why Studio 3's left menu runs in the order it does.

## What this rests on

- **Read directly:** OpenRocket's documentation, the RASAero II manual, NASA's 2027 Student Launch handbook, and eight student documents: [Georgia Tech 2018](https://usli.gatech.edu/sites/default/files/Georgia%20Institute%20of%20Technology%20-%202018%20-%20CDR%20-%20Documentation.pdf), [Johns Hopkins 2018](https://www.soundingrocket.org/uploads/9/0/6/4/9064598/124_project_report.pdf), [Texas A&M 2024](https://www.soundingrocket.org/uploads/9/0/6/4/9064598/example_technical_report.pdf), [Clarkson 2024](https://static1.squarespace.com/static/622a2eeb4667c54c3d6ce7dd/t/667eeb572777e717021c9b16/1719593816171/Team+20+-+Clarkson+University+-+2024+Technical+Report-compressed.pdf), [IREC 2025 team 160](https://nicomoldovean.weebly.com/uploads/1/3/5/7/135719812/team_160_project_techn..._to_the_2025_irec.pdf), [Central Florida 2023](https://ece.ucf.edu/seniordesign/fa2022sp2023/g39/Student%20Rocket%20Launch%20Initiative%20Silver%20Team%20Final%20Design%20Report.pdf), [Saint Louis 2024](https://peer.asee.org/48019.pdf) and [Georgia Tech's two-stage Material Girl](https://arxiv.org/pdf/2411.00807). Relevant passages were read, not every page.
- **Our own earlier study:** the [hands-on review](reviews/v1.5/student-workflow-walkthrough.md) of December 13, which ran OpenRocket and RASAero II.
- **Not covered:** nobody here has watched a student work. RockSim was never run, and its tutorials were only skimmed. Reports show what teams chose to write down, which hides most of the back and forth. Forum posts were only seen as search excerpts.

## What teams do

1. **Start from a target.** The altitude is set by the competition (NASA: 4,000 to 6,000 ft; IREC: 10,000 or 30,000 ft).
2. **Go round a quick loop: shape, motor, recovery, fly, look, change.** OpenRocket has three tabs in that order: Rocket Design, Motors & Configuration (which also holds recovery events), Flight Simulations. Johns Hopkins picked a fin size, computed stability and adjusted until it was 1 to 2 calibers. Georgia Tech changed the fins until stability passed 2.0, and flew the same rocket on several motors to choose one.
3. **Check in depth, often in a second program.** RASAero II is used for drag, stability and altitude at high speed. It takes weight and balance point as typed inputs, so the design usually exists elsewhere first. Fin flutter is checked against the simulated top speed. Wind drift and dispersion are run on the settled design.
4. **Close in on the altitude.** Georgia Tech designed to overshoot and trim with air brakes.
5. **Pass a review, and repeat.** NASA asks for the same predictions three times: at the preliminary, critical and flight-readiness reviews. The target altitude is declared at the critical review.
6. **Weigh the real rocket and predict again.** At flight readiness NASA requires the as-built vehicle in every simulation. Saint Louis and Harvey Mudd's [class assignment](https://pages.hmc.edu/spjut/AdvRoc/Assignments/assign2.md.html) weigh the rocket, find its balance point and override the model.
7. **Simulate the day, fly, compare.** NASA requires launch-day conditions in the model, a comparison with the flight data, and a drag estimate fed back into a new simulation.

## What moved from Studio 2

| Change | Why |
| --- | --- |
| Goal is first (was sixth, inside Site) | Everything is designed towards it |
| Flight comes straight after Recovery | That is the loop; OpenRocket's order |
| Loads comes after Flight | It needs the flight's speed. In Astraea, flutter is empty without a run, and loads and heating fall back to assumed values |
| Landing map and Monte Carlo share a step | Both answer "where does it come down" |
| Trade study and air brakes share a step, Tune | Both close in on the target altitude |
| Mass budget also appears in Build | The finished rocket has to be weighed and entered |
| Forecast moved to Launch, beside the flight card | Launch-day conditions |
| Flight logs are their own last step | Comparison with the prediction is a separate task after the flight |

## Weakest evidence

- **Aero after Flight.** RASAero II shows its drag plots before its flight simulation. They sit after here because OpenRocket users fly first and stability is always shown on the rocket.
- **Air brakes in Tune.** They are also a physical part.
- **Order within the last three groups** follows NASA's reviews; other competitions may differ.
