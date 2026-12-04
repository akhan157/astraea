// Headless OpenRocket 24.12 runner for the coverage-10pct simulator-agreement
// cases (SIMULATOR-CASES.md). Loads an .ork, picks the file's own simulation
// whose flight configuration names the requested motor, forces the frozen
// equivalent conditions and prints apogee, max Mach and the configuration.
// Usage: java -cp OpenRocket-24.12.jar OrRun.java <file.ork> <motor-substring>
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
    OpenRocketDocument doc = null;
    for (int attempt = 0; doc == null; attempt++) {
      try {
        doc = new GeneralRocketLoader(new File(args[0])).load();
      } catch (com.google.inject.ProvisionException e) {
        if (attempt > 60) throw e;
        Thread.sleep(500);
      }
    }
    String want = args[1].toLowerCase(Locale.ROOT);
    for (Simulation sim : doc.getSimulations()) {
      FlightConfiguration cfg = sim.getActiveConfiguration();
      String desc = cfg.getName();
      if (!desc.toLowerCase(Locale.ROOT).contains(want)) continue;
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
      System.out.printf(Locale.ROOT, "RESULT\t%s\t%s\tapogee=%.2f\tmaxMach=%.4f\trodVel=%.2f%n",
          new File(args[0]).getName(), desc, d.getMaxAltitude(), d.getMaxMachNumber(), d.getLaunchRodVelocity());
      return;
    }
    System.out.println("NOMATCH\t" + args[0] + "\t" + args[1]);
    for (Simulation sim : doc.getSimulations())
      System.out.println("  have: " + sim.getActiveConfiguration().getName());
  }
}
