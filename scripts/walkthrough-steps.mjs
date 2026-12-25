/** What the walkthrough videos show, in the order a new user needs it. Same story in both front ends. */
export default async function walkthrough({ page, flightline, say, click, glide, type, nav, tab, runIt, wait }) {
  const field = (name) => page.getByLabel(name).first();
  await say(flightline ? 'Astraea in 90 seconds. The menu on the left goes in order, top to bottom.' : 'Astraea in 90 seconds. Work down the menu on the left: Design, Flight, Verify, Build.', 'Start');

  await say('1. Shape your rocket. Pick a part, change a number.', 'Shape the rocket');
  await click(nav(flightline ? 'Parts' : 'Design'));
  await click(page.locator('[data-component-id]').filter({ hasText: /fin/i }).first());
  const span = page.getByRole('textbox', { name: /span/i }).or(page.getByRole('spinbutton', { name: /span/i })).first();
  await type(span, flightline ? '150' : '150');
  await page.keyboard.press('Enter');
  await wait(1200);
  await say('Balance and stability update as you type.');

  await say('2. Pick a motor. Search by name, or import a curve.', 'Pick a motor');
  await click(flightline ? nav('Motor') : page.getByRole('tab', { name: /Motor/ }).first());
  await wait(1200);

  await say('3. Say where you launch. Type the nearest town.', 'Set the launch site');
  if (flightline) await click(nav('Goal & pad')); else { await click(nav('Flight')); }
  await type(field('Find the launch site by town'), 'Huntsville, AL');
  await click(page.getByRole('button', { name: 'Find', exact: true }));
  await click(page.getByRole('button', { name: /Huntsville, Alabama/ }).first());
  await say('That sets the map, the weather and the height above sea level.');

  await say('4. Press Run simulation.', 'Fly it');
  await runIt();
  if (flightline) {
    await click(nav('Flight'));
    await wait(700);
    await say('Results show how high, how fast and how far it drifts.');
    await click(page.getByRole('button', { name: 'Show 3D flight' }).or(page.getByRole('button', { name: 'Show flight' })).or(page.getByRole('button', { name: /^Show / })).first());
    await wait(900);
    await click(page.getByRole('radio', { name: 'Ride along' }));
    await click(page.getByRole('button', { name: /^Play/ }).first());
    await say('Ride along with it, or watch the whole flight.');
    await wait(4500);
  } else {
    await click(page.getByRole('tab', { name: 'Results' }));
    await say('Results show how high, how fast and how far it drifts.');
    await click(page.getByRole('button', { name: '3D playback' }).first());
    await click(page.getByRole('button', { name: /^Play/ }).first());
    await say('3D playback shows the flight itself.');
    await wait(3500);
    await click(page.getByRole('button', { name: 'Hide 3D playback' }).first());
  }

  await say('5. See where it could land. Monte Carlo flies it 100 times.', 'See where it lands');
  if (flightline) { await click(nav('Landing')); await click(tab(/Monte Carlo/)); } else { const more = page.getByRole('button', { name: /Show studies/ }); if (await more.count()) await click(more.first()); await click(page.getByRole('tab', { name: /Monte Carlo/ }).first()); }
  await click(page.getByRole('button', { name: 'Use typical values' }).first());
  await click(page.getByRole('button', { name: /^Run \d+ flights/ }).first());
  await wait(6000);
  await say('The circle is where 90% of the flights came down.');

  await click(nav(flightline ? 'Checks' : 'Verify'));
  await say('6. Read the checks. Each problem links to the part that fixes it.', 'Read the checks');
  await wait(1500);

  if (flightline) {
    await click(nav('Launch day'));
    await click(tab('Flight card'));
    await say('7. Print the flight card for launch day.', 'Launch day');
    await wait(1200);
  } else {
    await click(nav('Build'));
    await say('7. Export drawings and build files.', 'Build files');
    await wait(1200);
  }

  await say('Save your work, and tell us what was confusing. Every note helps.', 'Save and send feedback');
  await click(page.locator('header').getByRole('button', { name: /^Save/ }).first());
  await wait(1500);
  await page.keyboard.press('Escape');
  await click(page.getByRole('button', { name: 'Feedback' }).first());
  await wait(2200);
  await page.keyboard.press('Escape');
  await say('A prediction, not permission to fly. Always check with your safety officer.');
}
