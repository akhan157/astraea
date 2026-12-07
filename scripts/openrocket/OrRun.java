// Headless OpenRocket 24.12 runner for the coverage-10pct simulator-agreement
// cases (SIMULATOR-CASES.md). Loads an .ork, picks the file's own simulation
// whose flight configuration names the requested motor, forces the frozen
// equivalent conditions and prints apogee, max Mach and the configuration.
// Usage: java -cp OpenRocket-24.12.jar OrRun.java <file.ork> <motor-substring>
//    or: ... OrRun.java <file.ork> --set <manufacturer> <designation> <diameter m> <length m>
//        (fly the file's first simulation with that motor from OpenRocket's own database)
import com.google.inject.Guice;
import com.google.inject.Injector;
import info.openrocket.core.document.OpenRocketDocument;
import info.openrocket.core.document.Simulation;
import info.openrocket.core.file.GeneralRocketLoader;
import info.openrocket.core.plugin.PluginModule;
import info.openrocket.core.rocketcomponent.FlightConfiguration;
import info.openrocket.core.simulation.SimulationOptions;
import info.openrocket.core.startup.Application;
import info.openrocket.swing.startup.GuiModule;
import java.io.File;
import java.util.Locale;

public class OrRun {
  public static void main(String[] args) throws Exception {
    System.setProperty("java.awt.headless", "true");
    GuiModule gui = new GuiModule();
    Injector injector = Guice.createInjector(gui, new PluginModule());
    Application.setInjector(injector);
    gui.startLoader();
    // The motor database loads on a background thread; loading a file before it
    // finishes makes OpenRocket try to show a wait dialog, which fails headless.
    // Retry until the database is ready instead.
    // Wait for the motor database first, whatever the file contains.
    for (int attempt = 0; ; attempt++) {
      try { Application.getThrustCurveMotorSetDatabase().getMotorSets(); break; }
      catch (com.google.inject.ProvisionException e) { if (attempt > 120) throw e; Thread.sleep(500); }
    }
    OpenRocketDocument doc = null;
    for (int attempt = 0; doc == null; attempt++) {
      try {
        doc = new GeneralRocketLoader(new File(args[0])).load();
      } catch (com.google.inject.ProvisionException e) {
        if (attempt > 60) throw e;
        Thread.sleep(500);
      }
    }
    if (args[1].equals("--set")) {
      var motors = Application.getThrustCurveMotorSetDatabase().findMotors(null, null, args[2], args[3], Double.parseDouble(args[4]), Double.parseDouble(args[5]));
      if (motors.isEmpty()) { System.out.println("NOMOTOR\t" + args[3]); return; }
      var mo = motors.get(0);
      System.out.printf(Locale.ROOT, "MOTOR\t%s\timpulse=%.1f\tlaunchMass=%.4f\tburnoutMass=%.4f\tn=%d%n", mo.getDesignation(), mo.getTotalImpulseEstimate(), mo.getLaunchMass(), mo.getBurnoutMass(), motors.size());
      Simulation sim;
      info.openrocket.core.rocketcomponent.FlightConfigurationId fcid;
      if (doc.getSimulations().isEmpty()) {
        fcid = new info.openrocket.core.rocketcomponent.FlightConfigurationId();
        doc.getRocket().createFlightConfiguration(fcid);
        doc.getRocket().setSelectedConfiguration(fcid);
        sim = new Simulation(doc, doc.getRocket());
        sim.setFlightConfigurationId(fcid);
        doc.addSimulation(sim);
      } else {
        sim = doc.getSimulations().get(0);
        fcid = sim.getFlightConfigurationId();
      }
      int set = 0;
      for (var c : doc.getRocket()) {
        if (c instanceof info.openrocket.core.rocketcomponent.MotorMount mm && mm.isMotorMount()) {
          var mc = new info.openrocket.core.motor.MotorConfiguration(mm, fcid);
          mc.setMotor(motors.get(0));
          mm.setMotorConfig(mc, fcid);
          set++;
        }
      }
      if (set == 0) {
        // No flagged mount: use the last body tube (Astraea's own fallback seat).
        info.openrocket.core.rocketcomponent.BodyTube lastTube = null;
        for (var c : doc.getRocket()) if (c instanceof info.openrocket.core.rocketcomponent.BodyTube bt) lastTube = bt;
        if (lastTube != null) {
          lastTube.setMotorMount(true);
          var mc = new info.openrocket.core.motor.MotorConfiguration(lastTube, fcid);
          mc.setMotor(motors.get(0));
          lastTube.setMotorConfig(mc, fcid);
          set = 1;
        }
      }
      if (set != 1) { System.out.println("MOUNTS\t" + set); return; }
      runAndPrint(sim, args[0]);
      return;
    }
    if (args[1].equals("--default")) {
      // The file's default motor configuration, with no stored simulation.
      var fcid = doc.getRocket().getSelectedConfiguration().getFlightConfigurationID();
      Simulation sim = new Simulation(doc, doc.getRocket());
      sim.setFlightConfigurationId(fcid);
      doc.addSimulation(sim);
      runAndPrint(sim, args[0]);
      return;
    }
    String want = args[1].toLowerCase(Locale.ROOT);
    for (Simulation sim : doc.getSimulations()) {
      FlightConfiguration cfg = sim.getActiveConfiguration();
      String desc = cfg.getName();
      if (!desc.toLowerCase(Locale.ROOT).contains(want)) continue;
      runAndPrint(sim, args[0]);
      return;
    }
    System.out.println("NOMATCH\t" + args[0] + "\t" + args[1]);
    for (Simulation sim : doc.getSimulations())
      System.out.println("  have: " + sim.getActiveConfiguration().getName());
  }

  static void runAndPrint(Simulation sim, String file) throws Exception {
      SimulationOptions o = sim.getOptions();
      o.setISAAtmosphere(true);
      o.setLaunchAltitude(0);
      o.setWindSpeedAverage(0);
      o.setWindTurbulenceIntensity(0);
      o.setLaunchRodLength(1.83);
      o.setLaunchRodAngle(Math.toRadians(2));
      o.setLaunchIntoWind(false);
      sim.simulate();
      var d = sim.getSimulatedData();
      var b = d.getBranch(0);
      java.util.function.Function<info.openrocket.core.simulation.FlightDataType, Double> first = (ty) -> { var v = b.get(ty); return v == null || v.isEmpty() ? Double.NaN : v.get(0); };
      java.util.function.Function<info.openrocket.core.simulation.FlightDataType, Double> maxOf = (ty) -> { var v = b.get(ty); return v == null ? Double.NaN : v.stream().mapToDouble(x -> x).filter(Double::isFinite).max().orElse(Double.NaN); };
      var tm = b.get(info.openrocket.core.simulation.FlightDataType.TYPE_MACH_NUMBER);
      var tcd = b.get(info.openrocket.core.simulation.FlightDataType.TYPE_DRAG_COEFF);
      var tt = b.get(info.openrocket.core.simulation.FlightDataType.TYPE_TIME);
      int im = 0; for (int i = 0; i < tm.size(); i++) if (tm.get(i) > tm.get(im)) im = i;
      System.out.printf(Locale.ROOT, "TRAJ\tmaxVel=%.1f\tapogeeTime=%.2f\tCDatMaxMach=%.3f\ttMaxMach=%.2f\tCD@M0.5=%.3f%n", d.getMaxVelocity(), d.getTimeToApogee(), tcd.get(im), tt.get(im),
          java.util.stream.IntStream.range(0, tm.size()).filter(i -> Math.abs(tm.get(i) - 0.5) < 0.02).mapToDouble(tcd::get).average().orElse(Double.NaN));
      System.out.printf(Locale.ROOT, "INPUTS\tmass0=%.4f\tcg0=%.4f\tcp0=%.4f\tstab0=%.3f\tmaxAoA=%.2f%n",
          first.apply(info.openrocket.core.simulation.FlightDataType.TYPE_MASS), first.apply(info.openrocket.core.simulation.FlightDataType.TYPE_CG_LOCATION),
          first.apply(info.openrocket.core.simulation.FlightDataType.TYPE_CP_LOCATION), first.apply(info.openrocket.core.simulation.FlightDataType.TYPE_STABILITY),
          Math.toDegrees(maxOf.apply(info.openrocket.core.simulation.FlightDataType.TYPE_AOA)));
      if (System.getenv("OR_EVENTS") != null) {
        for (var ev : b.getEvents()) System.out.printf(Locale.ROOT, "EVENT\t%.3f\t%s\t%s%n", ev.getTime(), ev.getType(), ev.getSource() == null ? "" : ev.getSource().getName());
        var ta = b.get(info.openrocket.core.simulation.FlightDataType.TYPE_TIME);
        var tv = b.get(info.openrocket.core.simulation.FlightDataType.TYPE_VELOCITY_TOTAL);
        var tms = b.get(info.openrocket.core.simulation.FlightDataType.TYPE_MASS);
        var tth = b.get(info.openrocket.core.simulation.FlightDataType.TYPE_THRUST_FORCE);
        var taoa = b.get(info.openrocket.core.simulation.FlightDataType.TYPE_AOA);
        var tcdd = b.get(info.openrocket.core.simulation.FlightDataType.TYPE_DRAG_COEFF);
        for (int i = 0; i < ta.size(); i += Math.max(1, ta.size() / 60)) System.out.printf(Locale.ROOT, "SAMPLE\tt=%.3f\tv=%.1f\tm=%.4f\tT=%.1f\taoa=%.1f\tCD=%.3f%n", ta.get(i), tv.get(i), tms.get(i), tth.get(i), Math.toDegrees(taoa.get(i)), tcdd.get(i));
      }
      System.out.printf(Locale.ROOT, "RESULT\t%s\t%s\tapogee=%.2f\tmaxMach=%.4f\trodVel=%.2f%n",
          new File(file).getName(), sim.getActiveConfiguration().getName(), d.getMaxAltitude(), d.getMaxMachNumber(), d.getLaunchRodVelocity());
  }
}
