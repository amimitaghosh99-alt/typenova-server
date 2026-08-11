/**
 * TypeNova Snippets Library
 * Curated text snippets for multiplayer typing races.
 */

export const SNIPPETS = [
  "In the quiet depths of hyperspace, vector engines hummed a steady rhythm while stellar navigators calibrated quantum sensors for the jump into sector seven.",
  "Neon reflections shimmered against wet pavement as cybernetic implants synchronized with the orbital satellite relay, transmitting encrypted telemetry in real time.",
  "True mastery of code lies not in writing complex systems, but in distilling intricate logic into elegant, readable, and maintainable algorithms.",
  "The command console flared to life with diagnostic warnings. Subroutine threads executed across parallel cores, resolving memory bottlenecks before critical failure.",
  "Across the cosmic void, light from distant supernovas carried ancient stories encoded in electromagnetic spectra, waiting for astronomer arrays to decipher their secrets.",
  "Refactoring an authoritative server architecture demands absolute clarity: clean socket connections, predictable event handlers, and seamless state synchronization.",
  "Synthetic intelligence algorithms processed petabytes of stream data per microsecond, rendering dynamic holographic interfaces for spaceflight controllers.",
  "As gravity thrusters engaged, atmospheric pressure stabilized inside the cockpit. The pilot initiated the terminal countdown, focused entirely on precision and velocity."
];

/**
 * Returns a random text snippet from the library.
 * @returns {string}
 */
export function getRandomSnippet() {
  const index = Math.floor(Math.random() * SNIPPETS.length);
  return SNIPPETS[index];
}
