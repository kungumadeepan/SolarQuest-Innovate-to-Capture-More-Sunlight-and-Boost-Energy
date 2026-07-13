// SOLARQUEST - SYSTEM SIMULATOR & INTERACTIVE GAME ENGINE

// 1. STATE & CONSTANTS
const state = {
    // Environmental
    time: 12.0,             // 0.0 - 23.9
    latitude: 35,          // -90 to 90 degrees
    seasonDay: 172,        // 172 = Summer Solstice, 80 = Equinox, 355 = Winter Solstice
    groundType: 'grass',    // grass, sand, concrete, snow
    albedo: 0.2,           // Reflectance ratio
    
    // Panel settings
    trackingMode: 'fixed',  // fixed, single, dual
    tilt: 35,              // 0 to 90 degrees
    azimuth: 180,          // 0 to 360 degrees (180 = South)
    
    // Unlocked Innovations (Purchased upgrades)
    upgrades: {
        bifacial: false,
        tandem: false,
        cooling: false,
        arc: false
    },
    
    // Game currency and progression
    energyPoints: 0,
    activeQuest: 'sandbox', // sandbox, sahara, arctic, equator
    questRecords: {
        sahara: 0,
        arctic: 0,
        equator: 0
    },
    
    // Simulation execution states
    isPlaying: true,
    timeSpeed: 0.5,        // hours per real-world second
    lastTimestamp: 0,
    dailyYield: 0.0,       // Cumulative energy generated in current day (kWh)
    currentPower: 0.0,     // Real-time Power output (Watts)
    systemEfficiency: 0.18, // Real-time panel efficiency
    
    // Hourly data cache for drawing performance curves
    hourlyBaseline: Array(24).fill(0),
    hourlyActive: Array(24).fill(0)
};

// Physics Constants
const ARRAY_AREA = 10; // 10 square meters panel array
const NOCT = 45;       // Nominal Operating Cell Temperature (°C)
const TEMP_COEFF = -0.004; // -0.4% efficiency drop per °C above 25°C

const ALBEDO_VALUES = {
    grass: 0.20,
    sand: 0.40,
    concrete: 0.30,
    snow: 0.80
};

const QUEST_CONFIGS = {
    sandbox: {
        name: "Sandbox Experiment",
        target: 0,
        reward: 0,
        latitude: 35,
        ground: 'grass',
        season: 172,
        desc: "Experiment freely! Unlock upgrades and test optimal parameters."
    },
    sahara: {
        name: "Sahara Desert Furnace",
        target: 18.0, // kWh
        reward: 150,
        latitude: 23,
        ground: 'sand',
        season: 172,
        desc: "Extreme ambient heat reduces efficiency. active cooling is critical."
    },
    arctic: {
        name: "Arctic Albedo Capture",
        target: 12.0, // kWh
        reward: 200,
        latitude: 78,
        ground: 'snow',
        season: 80, // Spring equinox, low sun but high reflection
        desc: "Norway low sun angles. Tilt panels high and utilize ground reflection."
    },
    equator: {
        name: "Equatorial Tracking",
        target: 22.0, // kWh
        reward: 250,
        latitude: 0,
        ground: 'grass',
        season: 80, // sun passes overhead
        desc: "Maximize daily yield by following the sun's overhead path."
    }
};

// 2. MATH & PHYSICS ENGINE
// Calculate Sun unit vector and Panel unit normal vector in 3D Space
// coordinate system: +Z = UP, +Y = NORTH, +X = EAST
function calculatePhysics(timeOfDay, latitudeDeg, seasonDay, tiltDeg, azimuthDeg, trackingMode) {
    const latRad = latitudeDeg * Math.PI / 180;
    
    // 1. Solar declination angle delta
    const delta = 23.45 * Math.sin((360 / 365) * (284 + seasonDay) * Math.PI / 180) * Math.PI / 180;
    
    // 2. Hour angle H
    const H = 15 * (timeOfDay - 12) * Math.PI / 180;
    
    // 3. Solar elevation (altitude) angle alpha
    let sinAlpha = Math.sin(latRad) * Math.sin(delta) + Math.cos(latRad) * Math.cos(delta) * Math.cos(H);
    sinAlpha = Math.max(-1.0, Math.min(1.0, sinAlpha));
    const alpha = Math.asin(sinAlpha); // in radians
    
    // If sun is below horizon, it's night
    const isDay = alpha > 0;
    
    // 4. Solar Azimuth (compass angle from North)
    let cosPsi = (Math.sin(alpha) * Math.sin(latRad) - Math.sin(delta)) / (Math.cos(alpha) * Math.cos(latRad));
    cosPsi = Math.max(-1.0, Math.min(1.0, cosPsi));
    let psi = Math.acos(cosPsi); // azimuth in radians from South
    
    // Adjust compass azimuth relative to North (0-360 clockwise)
    let sunAzimuthDeg = 180; // Default facing South
    if (isDay) {
        let psiDeg = psi * 180 / Math.PI;
        if (timeOfDay < 12) {
            sunAzimuthDeg = 180 - psiDeg; // morning, sun in East
        } else {
            sunAzimuthDeg = 180 + psiDeg; // afternoon, sun in West
        }
    } else {
        // Night approximation path
        sunAzimuthDeg = (timeOfDay * 15 + 180) % 360;
    }
    
    const sunElevationDeg = isDay ? (alpha * 180 / Math.PI) : 0;
    
    // Construct Sun Vector (Unit Vector)
    const sunDir = { x: 0, y: 0, z: 0 };
    if (isDay) {
        const sunAzRad = sunAzimuthDeg * Math.PI / 180;
        const cosElev = Math.cos(alpha);
        sunDir.z = Math.sin(alpha);
        sunDir.y = cosElev * Math.cos(sunAzRad); // North component
        sunDir.x = cosElev * Math.sin(sunAzRad); // East component
    }

    // Determine panel geometry (Tilt & Azimuth) based on tracking system
    let panelTiltDeg = tiltDeg;
    let panelAzimuthDeg = azimuthDeg;
    
    if (trackingMode === 'single') {
        // Single-Axis Tracker rotating on North-South axis (East-West tracking)
        if (isDay) {
            // Project sun onto X-Z plane to find the tilt angle
            const angleRad = Math.atan2(sunDir.x, sunDir.z);
            panelTiltDeg = Math.min(90, Math.max(0, Math.abs(angleRad * 180 / Math.PI)));
            panelAzimuthDeg = (angleRad >= 0) ? 90 : 270; // East or West
        } else {
            panelTiltDeg = 0;
            panelAzimuthDeg = 180;
        }
    } else if (trackingMode === 'dual') {
        // Dual-Axis Tracker points directly at the Sun
        if (isDay) {
            panelTiltDeg = 90 - sunElevationDeg;
            panelAzimuthDeg = sunAzimuthDeg;
        } else {
            panelTiltDeg = 0;
            panelAzimuthDeg = 180;
        }
    }
    
    // Construct Panel Normal Vector
    const panelTiltRad = panelTiltDeg * Math.PI / 180;
    const panelAzRad = panelAzimuthDeg * Math.PI / 180;
    
    const panelNormal = {
        z: Math.cos(panelTiltRad),
        y: Math.sin(panelTiltRad) * Math.cos(panelAzRad),
        x: Math.sin(panelTiltRad) * Math.sin(panelAzRad)
    };
    
    // Angle of Incidence: dot product between Sun vector and Panel normal vector
    let cosIncidence = 0;
    if (isDay) {
        cosIncidence = sunDir.x * panelNormal.x + sunDir.y * panelNormal.y + sunDir.z * panelNormal.z;
        cosIncidence = Math.max(0.0, Math.min(1.0, cosIncidence));
    }
    const incidenceDeg = isDay ? (Math.acos(cosIncidence) * 180 / Math.PI) : 0;
    
    // Calculate Atmospheric Attenuation (DNI Model)
    let dni = 0;
    let dhi = 0;
    if (isDay) {
        // Air Mass index
        const airMass = 1.0 / Math.max(0.1, Math.sin(alpha));
        dni = 1367 * Math.pow(0.7, Math.pow(Math.min(15, airMass), 0.678));
        dhi = 0.12 * dni; // scattered ambient sky radiation
    }
    
    return {
        isDay,
        sunElevation: sunElevationDeg,
        sunAzimuth: sunAzimuthDeg,
        panelTilt: panelTiltDeg,
        panelAzimuth: panelAzimuthDeg,
        incidenceAngle: incidenceDeg,
        cosIncidence,
        dni,
        dhi,
        sunDir,
        panelNormal
    };
}

// Calculate total electrical power generated by active configuration
function calculatePowerOutput(physics, overrides = {}) {
    const upgrades = overrides.upgrades || state.upgrades;
    const groundType = overrides.groundType || state.groundType;
    const albedo = ALBEDO_VALUES[groundType];
    
    if (!physics.isDay) return { power: 0, temp: getAmbientTemp(overrides.latitude || state.latitude, overrides.seasonDay || state.seasonDay, physics.isDay), eff: 0 };
    
    // 1. Direct Irradiance captured
    let directIrr = physics.dni * physics.cosIncidence;
    
    // Reflective losses reduction if ARC coating is active
    if (directIrr > 0) {
        const thetaRad = physics.incidenceAngle * Math.PI / 180;
        // Fresnel approximation reflection increases steeply at high incidence angles
        const refCoeff = Math.pow(Math.sin(thetaRad), 5);
        const refFactor = upgrades.arc ? 0.02 : 0.08; // 2% reflection vs 8%
        directIrr = directIrr * (1.0 - refCoeff * refFactor);
    }
    
    // 2. Diffuse sky irradiance captured
    const tiltRad = physics.panelTilt * Math.PI / 180;
    const diffuseIrr = physics.dhi * (1.0 + Math.cos(tiltRad)) / 2;
    
    // 3. Ground reflected albedo irradiance
    const groundIrrTotal = (physics.dni * Math.sin(physics.sunElevation * Math.PI / 180) + physics.dhi) * albedo;
    const albedoFront = groundIrrTotal * (1.0 - Math.cos(tiltRad)) / 2;
    
    // 4. Backside Bifacial capture
    let albedoBack = 0;
    if (upgrades.bifacial) {
        // Albedo hitting back sheet view factor
        albedoBack = groundIrrTotal * (1.0 - Math.cos(Math.PI - tiltRad)) / 2;
        // Bifacial factor (75% capture efficiency of rear glass)
        albedoBack = albedoBack * 0.75;
    }
    
    const totalIrradiance = directIrr + diffuseIrr + albedoFront + albedoBack;
    
    // 5. Thermal module model
    const ambientTemp = getAmbientTemp(overrides.latitude || state.latitude, overrides.seasonDay || state.seasonDay, true);
    
    let cellTemp = ambientTemp + totalIrradiance * (NOCT - 20) / 800;
    if (upgrades.cooling) {
        // Active cooling keeps temperature at ambient + 5°C maximum
        cellTemp = Math.min(cellTemp, ambientTemp + 5);
    }
    
    // 6. Efficiency module
    const baseEff = upgrades.tandem ? 0.305 : 0.18; // 30.5% Tandem vs 18% standard
    const tempDelta = Math.max(0, cellTemp - 25);
    const effLoss = tempDelta * TEMP_COEFF;
    const actualEfficiency = Math.max(0.02, baseEff * (1.0 + effLoss));
    
    // 7. Output in Watts
    const power = totalIrradiance * ARRAY_AREA * actualEfficiency;
    
    return {
        power,
        temp: cellTemp,
        eff: actualEfficiency,
        irradiance: totalIrradiance
    };
}

// Helper to determine ambient temperature based on location and season
function getAmbientTemp(latitude, seasonDay, isDay) {
    // Base temperature model relative to equator proximity
    const distFromEquator = Math.abs(latitude);
    let baseTemp = 30.0 - (distFromEquator * 0.45); // Equator = 30°C, Pole = -10°C
    
    // Season temperature shift
    const latSign = latitude >= 0 ? 1 : -1;
    // Summer in Northern hemisphere (seasonDay=172) is hot
    const summerPhase = Math.cos((seasonDay - 172) * 2 * Math.PI / 365);
    const seasonalShift = 10.0 * summerPhase * latSign;
    
    baseTemp += seasonalShift;
    
    // Night cooling
    if (!isDay) baseTemp -= 8.0;
    
    return baseTemp;
}

// 3. GAMEPLAY & PROGRESSION ENGINE
function switchQuest(questId) {
    if (!QUEST_CONFIGS[questId]) return;
    
    state.activeQuest = questId;
    const config = QUEST_CONFIGS[questId];
    
    // Apply environmental setup to match quest parameters
    state.latitude = config.latitude;
    state.groundType = config.ground;
    state.albedo = ALBEDO_VALUES[config.ground];
    state.seasonDay = config.season;
    state.dailyYield = 0.0;
    
    // Reset simulation time to sunrise (6:00 AM) to start the quest fresh
    state.time = 6.0;
    
    // Update controls values
    document.getElementById('slider-latitude').value = state.latitude;
    document.getElementById('select-ground').value = state.groundType;
    document.getElementById('select-season').value = state.seasonDay;
    
    // Rebuild baseline hourly metrics
    buildBaselineCurve();
    
    // Update DOM UI elements
    updateQuestUI();
}

function checkQuestCompletion() {
    if (state.activeQuest === 'sandbox') return;
    
    const config = QUEST_CONFIGS[state.activeQuest];
    
    // Update progress bar
    const progressPercent = Math.min(100, (state.dailyYield / config.target) * 100);
    const cardEl = document.querySelector(`.quest-card[data-quest-id="${state.activeQuest}"]`);
    if (cardEl) {
        const bar = cardEl.querySelector('.quest-progress');
        if (bar) bar.style.width = `${progressPercent}%`;
    }
    
    // Check target threshold
    if (state.dailyYield >= config.target) {
        // Complete Quest!
        const record = state.questRecords[state.activeQuest];
        if (state.dailyYield > record) {
            state.questRecords[state.activeQuest] = state.dailyYield;
            // Reward Energy Points!
            addEnergyPoints(config.reward);
            
            // Show Success popup
            showSuccessModal(config.name, state.dailyYield.toFixed(2) + " kWh", config.reward);
        }
        
        // Mark quest card as complete
        if (cardEl) {
            cardEl.classList.add('completed');
            const statusText = cardEl.querySelector('.quest-status-text');
            if (statusText) statusText.innerHTML = `<i class="fa-solid fa-circle-check text-green"></i> Unlocked! Record: ${state.dailyYield.toFixed(2)} kWh`;
        }
        
        // Reset to sandbox mode automatically to prevent looping alerts
        switchQuest('sandbox');
    }
}

function addEnergyPoints(amount) {
    state.energyPoints += amount;
    document.getElementById('stat-revenue').textContent = `${Math.floor(state.energyPoints)} EP`;
    updateInnovationShopButtons();
}

function buyUpgrade(upgradeKey) {
    const prices = {
        bifacial: 100,
        tandem: 250,
        cooling: 150,
        arc: 75
    };
    
    const cost = prices[upgradeKey];
    if (state.energyPoints >= cost && !state.upgrades[upgradeKey]) {
        state.energyPoints -= cost;
        state.upgrades[upgradeKey] = true;
        
        // Update DOM
        document.getElementById('stat-revenue').textContent = `${Math.floor(state.energyPoints)} EP`;
        const itemEl = document.getElementById(`upgrade-${upgradeKey}`);
        itemEl.classList.add('unlocked');
        const btn = itemEl.querySelector('.btn-buy');
        btn.textContent = "Active / Installed";
        btn.disabled = true;
        
        // Visual indicator in badge row
        if (upgradeKey === 'cooling') {
            document.getElementById('badge-cooling').classList.remove('hide');
        }
        
        // Re-evaluate shop and rebuild graphs
        updateInnovationShopButtons();
        buildBaselineCurve(); // Upgrade changes optimized layout relative to baseline
        
        // Alert user
        spawnFloatingIndicator(`Installed ${upgradeKey.toUpperCase()}!`, 'var(--color-cyan)');
    }
}

// 4. GRAPHICS & CANVAS RENDERERS

// Setup Canvas size scaling for high-DPI displays
function resizeCanvas(canvas, container) {
    const rect = container.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    canvas.width = rect.width * dpr;
    canvas.height = rect.height * dpr;
    
    // Scale context back to normal size
    const ctx = canvas.getContext('2d');
    ctx.scale(dpr, dpr);
}

// Draw the main animated solar simulation dashboard
function drawSimulation() {
    const canvas = document.getElementById('simulation-canvas');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const width = canvas.width / (window.devicePixelRatio || 1);
    const height = canvas.height / (window.devicePixelRatio || 1);
    
    ctx.clearRect(0, 0, width, height);
    
    // Retrieve coordinates
    const phys = calculatePhysics(state.time, state.latitude, state.seasonDay, state.tilt, state.azimuth, state.trackingMode);
    const output = calculatePowerOutput(phys);
    
    // Update stats globally
    state.currentPower = output.power;
    state.systemEfficiency = output.eff;
    updateHUD(phys, output);
    
    // DRAW SKY BACKGROUND GRADIENT
    const skyGrad = ctx.createLinearGradient(0, 0, 0, height);
    const hour = state.time;
    
    if (hour < 5 || hour > 20) {
        // Deep Night
        skyGrad.addColorStop(0, '#020308');
        skyGrad.addColorStop(1, '#0b0f1d');
    } else if (hour >= 5 && hour < 7) {
        // Dawn
        const ratio = (hour - 5) / 2;
        skyGrad.addColorStop(0, blendColors('#020308', '#1e1b4b', ratio));
        skyGrad.addColorStop(0.6, blendColors('#0b0f1d', '#b45309', ratio));
        skyGrad.addColorStop(1, blendColors('#0b0f1d', '#3b0764', ratio));
    } else if (hour >= 7 && hour < 17) {
        // Day
        skyGrad.addColorStop(0, '#0c1938');
        skyGrad.addColorStop(0.7, '#1e3a8a');
        skyGrad.addColorStop(1, '#2563eb');
    } else if (hour >= 17 && hour < 19) {
        // Dusk
        const ratio = (hour - 17) / 2;
        skyGrad.addColorStop(0, blendColors('#0c1938', '#3b0764', ratio));
        skyGrad.addColorStop(0.6, blendColors('#2563eb', '#ea580c', ratio));
        skyGrad.addColorStop(1, blendColors('#1e1b4b', '#7c2d12', ratio));
    } else {
        // Transition to Night
        const ratio = (hour - 19) / 1;
        skyGrad.addColorStop(0, blendColors('#3b0764', '#020308', ratio));
        skyGrad.addColorStop(1, blendColors('#7c2d12', '#0b0f1d', ratio));
    }
    ctx.fillStyle = skyGrad;
    ctx.fillRect(0, 0, width, height);

    // DRAW STARS DURING NIGHT
    if (hour < 6 || hour > 19) {
        ctx.fillStyle = "rgba(255, 255, 255, 0.4)";
        for (let i = 0; i < 30; i++) {
            const starX = (Math.sin(i * 99) * 0.5 + 0.5) * width;
            const starY = (Math.cos(i * 37) * 0.5 + 0.5) * (height * 0.65);
            ctx.beginPath();
            ctx.arc(starX, starY, Math.sin(state.time * 2 + i) > 0 ? 1 : 0.5, 0, Math.PI * 2);
            ctx.fill();
        }
    }

    // DRAW SUN PATH ARC (Dotted)
    ctx.beginPath();
    ctx.setLineDash([4, 4]);
    ctx.strokeStyle = "rgba(255, 255, 255, 0.12)";
    ctx.lineWidth = 1.5;
    ctx.arc(width / 2, height * 0.8, width * 0.4, Math.PI, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]); // Reset dash

    // DRAW SUN
    if (phys.isDay) {
        // Map sun position onto rendering coordinates
        // Sun elevation: 0 to 90 degrees -> maps to angles around arc
        const angle = Math.PI + (state.time - 6) / 12 * Math.PI; // Maps sunrise to sunset (6am to 6pm)
        const sunRadius = width * 0.4;
        const sunX = width / 2 + Math.cos(angle) * sunRadius;
        const sunY = height * 0.8 + Math.sin(angle) * sunRadius * 0.7; // Squashed vertical aspect
        
        // Draw Sun glow
        const glowGrad = ctx.createRadialGradient(sunX, sunY, 4, sunX, sunY, 25);
        glowGrad.addColorStop(0, 'rgba(255, 255, 255, 1)');
        glowGrad.addColorStop(0.3, 'rgba(254, 240, 138, 0.8)');
        glowGrad.addColorStop(1, 'rgba(245, 158, 11, 0)');
        
        ctx.fillStyle = glowGrad;
        ctx.beginPath();
        ctx.arc(sunX, sunY, 30, 0, Math.PI * 2);
        ctx.fill();
        
        ctx.fillStyle = '#fff';
        ctx.beginPath();
        ctx.arc(sunX, sunY, 8, 0, Math.PI * 2);
        ctx.fill();
        
        // DRAW DIRECT SUNLIGHT RAYS HIT THE PANEL
        if (output.power > 0) {
            ctx.strokeStyle = `rgba(254, 240, 138, ${Math.min(0.7, 0.2 + phys.cosIncidence * 0.5)})`;
            ctx.lineWidth = 1;
            
            // Draw 4 direct photon ray vectors
            const targetX = width / 2;
            const targetY = height * 0.65;
            
            for (let i = -15; i <= 15; i += 10) {
                ctx.beginPath();
                ctx.moveTo(sunX, sunY);
                // Spread landing offsets on solar panel representation
                const normalTiltRad = phys.panelTilt * Math.PI / 180;
                const panelProjectionOffset = Math.sin(normalTiltRad) * i;
                ctx.lineTo(targetX + i * 2, targetY - panelProjectionOffset * 0.4);
                ctx.stroke();
            }
        }
    }

    // DRAW GROUND SURFACE
    let groundColor = '#1b4332'; // grass
    if (state.groundType === 'sand') groundColor = '#b45309';
    if (state.groundType === 'concrete') groundColor = '#374151';
    if (state.groundType === 'snow') groundColor = '#e5e7eb';
    
    ctx.fillStyle = groundColor;
    ctx.fillRect(0, height * 0.72, width, height * 0.28);
    
    // Draw albedo reflections bouncing from ground to panel back (if bifacial active)
    if (phys.isDay && state.upgrades.bifacial) {
        ctx.strokeStyle = `rgba(6, 182, 212, ${0.1 + state.albedo * 0.4})`;
        ctx.lineWidth = 1;
        
        // Bouncing vectors
        const panelX = width / 2;
        const panelY = height * 0.65;
        
        ctx.beginPath();
        ctx.moveTo(panelX - 50, height * 0.72);
        ctx.lineTo(panelX - 10, panelY + 5);
        ctx.moveTo(panelX + 50, height * 0.72);
        ctx.lineTo(panelX + 10, panelY + 5);
        ctx.stroke();
        
        // Tiny upward dust sparks (reflectance particles)
        ctx.fillStyle = "rgba(6, 182, 212, 0.4)";
        for (let i = 0; i < 4; i++) {
            const px = panelX + (Math.sin(Date.now() / 200 + i * 50) * 40);
            const py = height * 0.72 - ((Date.now() / 15 + i * 20) % 25);
            ctx.beginPath();
            ctx.arc(px, py, 1.2, 0, Math.PI * 2);
            ctx.fill();
        }
    }

    // DRAW THE SOLAR PANEL (Centerpiece)
    const centerX = width / 2;
    const centerY = height * 0.65;
    const panelWidth = 64;
    const panelThickness = 4;
    
    ctx.save();
    ctx.translate(centerX, centerY);
    
    // Rotate panel based on calculated geometry tilt angle
    // In 2D, panel tilt: 0° is flat (horizontal, rotation angle 0), 90° is vertical (perpendicular, rotation -PI/2)
    // Scale representation: tilt relative to horizontal
    const displayTiltRad = -phys.panelTilt * Math.PI / 180;
    ctx.rotate(displayTiltRad);
    
    // Backside Glass highlight (Bifacial)
    if (state.upgrades.bifacial) {
        ctx.fillStyle = 'rgba(6, 182, 212, 0.4)';
        ctx.fillRect(-panelWidth/2 - 1, -panelThickness - 1, panelWidth + 2, panelThickness + 2);
    }
    
    // Solar Panel base block
    ctx.fillStyle = '#0f172a'; // Deep blue dark silicon
    ctx.fillRect(-panelWidth / 2, -panelThickness / 2, panelWidth, panelThickness);
    
    // Grid cells on panel front
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.15)';
    ctx.lineWidth = 1;
    for (let x = -panelWidth/2 + 8; x < panelWidth/2; x += 8) {
        ctx.beginPath();
        ctx.moveTo(x, -panelThickness/2);
        ctx.lineTo(x, panelThickness/2);
        ctx.stroke();
    }
    
    // Temperature Heat Glow overlay (if hot)
    if (output.temp > 35) {
        const glowOpacity = Math.min(0.65, (output.temp - 35) / 40); // caps glow opacity
        ctx.fillStyle = `rgba(239, 68, 68, ${glowOpacity})`;
        ctx.fillRect(-panelWidth / 2, -panelThickness / 2, panelWidth, panelThickness);
    }
    
    // Active cooling system overlay (water mist flow)
    if (state.upgrades.cooling && output.power > 0) {
        ctx.fillStyle = 'rgba(6, 182, 212, 0.35)';
        for (let i = 0; i < 6; i++) {
            const bubbleX = -panelWidth/2 + ((Date.now() / 8 + i * 25) % panelWidth);
            ctx.beginPath();
            ctx.arc(bubbleX, -panelThickness/2 - 1.5, 1.5, 0, Math.PI * 2);
            ctx.fill();
        }
    }
    
    ctx.restore();
    
    // DRAW PANEL MOUNTING BRACKET STAND
    ctx.strokeStyle = '#4b5563';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(centerX, centerY);
    ctx.lineTo(centerX, height * 0.72); // Pole stand
    ctx.stroke();
    
    ctx.strokeStyle = '#1f2937';
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.moveTo(centerX - 12, height * 0.72);
    ctx.lineTo(centerX + 12, height * 0.72); // Foot base
    ctx.stroke();
}

// Draw Daily Power Output curves
function drawPerformanceCharts() {
    const canvas = document.getElementById('analytics-canvas');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const width = canvas.width / (window.devicePixelRatio || 1);
    const height = canvas.height / (window.devicePixelRatio || 1);
    
    ctx.clearRect(0, 0, width, height);
    
    const paddingLeft = 45;
    const paddingRight = 15;
    const paddingTop = 15;
    const paddingBottom = 25;
    
    const graphWidth = width - paddingLeft - paddingRight;
    const graphHeight = height - paddingTop - paddingBottom;
    
    // Draw Grid Lines & Axes
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.05)';
    ctx.lineWidth = 1;
    ctx.fillStyle = 'rgba(255, 255, 255, 0.4)';
    ctx.font = '9px Inter';
    ctx.textAlign = 'right';
    
    // Y-Axis labels (Watts)
    const maxPowerScale = 3000; // max watts scale
    for (let i = 0; i <= 3; i++) {
        const value = Math.floor(maxPowerScale * (i / 3));
        const y = height - paddingBottom - (graphHeight * (i / 3));
        
        ctx.beginPath();
        ctx.moveTo(paddingLeft, y);
        ctx.lineTo(width - paddingRight, y);
        ctx.stroke();
        
        ctx.fillText(value + " W", paddingLeft - 8, y + 3);
    }
    
    // X-Axis labels (Hours)
    ctx.textAlign = 'center';
    for (let hour = 0; hour <= 24; hour += 4) {
        const x = paddingLeft + (graphWidth * (hour / 24));
        const yLabel = height - 8;
        
        ctx.beginPath();
        ctx.moveTo(x, paddingTop);
        ctx.lineTo(x, height - paddingBottom);
        ctx.stroke();
        
        ctx.fillText(hour + "h", x, yLabel);
    }
    
    // Plot Line Helper
    function plotCurve(dataArray, strokeStyle, shadowColor) {
        ctx.beginPath();
        ctx.strokeStyle = strokeStyle;
        ctx.lineWidth = 2.5;
        
        if (shadowColor) {
            ctx.shadowColor = shadowColor;
            ctx.shadowBlur = 6;
        }
        
        for (let h = 0; h < 24; h++) {
            const val = dataArray[h];
            const x = paddingLeft + (graphWidth * (h / 23));
            const y = height - paddingBottom - (graphHeight * (val / maxPowerScale));
            
            if (h === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
        }
        ctx.stroke();
        ctx.shadowBlur = 0; // Reset shadow
    }
    
    // 1. Draw Baseline Curve (Gray)
    plotCurve(state.hourlyBaseline, '#4b5563', null);
    
    // 2. Draw Active Config Curve (Gold)
    plotCurve(state.hourlyActive, '#f59e0b', 'rgba(245, 158, 11, 0.4)');
    
    // 3. Draw vertical marker tracking current simulation hour
    const markerX = paddingLeft + (graphWidth * (state.time / 24));
    ctx.strokeStyle = 'rgba(6, 182, 212, 0.7)';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([2, 2]);
    ctx.beginPath();
    ctx.moveTo(markerX, paddingTop);
    ctx.lineTo(markerX, height - paddingBottom);
    ctx.stroke();
    ctx.setLineDash([]);
}

// Cache full 24h profiles for baseline vs active configuration curves
function buildBaselineCurve() {
    // 1. Baseline simulation (Fixed 35° Tilt, Facing South 180°, Std Silicon, Grass Albedo, no upgrades)
    const baseUpgrades = { bifacial: false, tandem: false, cooling: false, arc: false };
    
    for (let h = 0; h < 24; h++) {
        const phys = calculatePhysics(h, state.latitude, state.seasonDay, 35, 180, 'fixed');
        const output = calculatePowerOutput(phys, { upgrades: baseUpgrades });
        state.hourlyBaseline[h] = output.power;
    }
    
    // 2. Active Config simulation curve
    rebuildActiveCurve();
}

function rebuildActiveCurve() {
    for (let h = 0; h < 24; h++) {
        const phys = calculatePhysics(h, state.latitude, state.seasonDay, state.tilt, state.azimuth, state.trackingMode);
        const output = calculatePowerOutput(phys);
        state.hourlyActive[h] = output.power;
    }
}

// 5. USER INTERFACE BINDINGS & UPDATE LOOPS
function updateHUD(physics, output) {
    document.getElementById('stat-power').textContent = `${output.power.toFixed(1)} W`;
    document.getElementById('stat-efficiency').textContent = `${(output.eff * 100).toFixed(1)}%`;
    
    // HUD overlay boxes inside canvas container
    document.getElementById('hud-sun-elev').textContent = `${physics.sunElevation.toFixed(1)}°`;
    document.getElementById('hud-incidence').textContent = physics.isDay ? `${physics.incidenceAngle.toFixed(1)}°` : '—';
    document.getElementById('hud-irradiance').textContent = physics.isDay ? `${Math.floor(output.irradiance)} W/m²` : '0 W/m²';
    document.getElementById('hud-temp').textContent = `${output.temp.toFixed(1)}°C`;
    
    // Badges Row
    let modeText = 'Fixed Tilt';
    if (state.trackingMode === 'single') modeText = '1-Axis Tracker';
    if (state.trackingMode === 'dual') modeText = '2-Axis Tracker';
    document.getElementById('badge-tracking').textContent = modeText;
    document.getElementById('badge-reflection').textContent = `Albedo: ${Math.floor(state.albedo * 100)}%`;
}

function updateQuestUI() {
    const config = QUEST_CONFIGS[state.activeQuest];
    
    // Clear selections on sidebar quest board
    document.querySelectorAll('.quest-card').forEach(card => {
        card.classList.remove('active');
    });
    
    const activeCard = document.querySelector(`.quest-card[data-quest-id="${state.activeQuest}"]`);
    if (activeCard) activeCard.classList.add('active');
    
    // Update top header display banner
    const displayContainer = document.getElementById('active-quest-display');
    const headerGoal = document.getElementById('quest-header-goal');
    
    if (state.activeQuest === 'sandbox') {
        displayContainer.className = 'active-quest-header';
        headerGoal.textContent = "Experiment freely!";
        displayContainer.querySelector('.quest-tag').textContent = "Sandbox Mode";
    } else {
        displayContainer.className = 'active-quest-header active-mission';
        headerGoal.textContent = `Target: Generate ${config.target.toFixed(1)} kWh today`;
        displayContainer.querySelector('.quest-tag').textContent = `Active Quest: ${config.name}`;
    }
}

function updateInnovationShopButtons() {
    const prices = {
        bifacial: 100,
        tandem: 250,
        cooling: 150,
        arc: 75
    };
    
    Object.keys(prices).forEach(key => {
        const cost = prices[key];
        const btn = document.querySelector(`.btn-buy[data-upgrade="${key}"]`);
        
        if (state.upgrades[key]) {
            btn.textContent = "Active / Installed";
            btn.disabled = true;
            btn.parentElement.classList.add('unlocked');
        } else {
            btn.textContent = `Install (${cost} EP)`;
            if (state.energyPoints >= cost) {
                btn.disabled = false;
                btn.classList.add('enabled');
            } else {
                btn.disabled = true;
                btn.classList.remove('enabled');
            }
        }
    });
}

// Utility blending colors for ambient sky transitions
function blendColors(c1, c2, ratio) {
    const r1 = parseInt(c1.substring(1, 3), 16);
    const g1 = parseInt(c1.substring(3, 5), 16);
    const b1 = parseInt(c1.substring(5, 7), 16);
    
    const r2 = parseInt(c2.substring(1, 3), 16);
    const g2 = parseInt(c2.substring(3, 5), 16);
    const b2 = parseInt(c2.substring(5, 7), 16);
    
    const r = Math.floor(r1 + (r2 - r1) * ratio);
    const g = Math.floor(g1 + (g2 - g1) * ratio);
    const b = Math.floor(b1 + (b2 - b1) * ratio);
    
    return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${b.toString(16).padStart(2, '0')}`;
}

// Floater sparks for unlocks or triggers
function spawnFloatingIndicator(message, color) {
    const floater = document.createElement('div');
    floater.style.position = 'fixed';
    floater.style.bottom = '80px';
    floater.style.right = '40px';
    floater.style.background = 'rgba(10, 15, 28, 0.9)';
    floater.style.border = `1px solid ${color || 'var(--color-amber)'}`;
    floater.style.boxShadow = `0 4px 15px ${color || 'var(--color-amber)'}25`;
    floater.style.color = '#fff';
    floater.style.padding = '0.5rem 1rem';
    floater.style.borderRadius = '8px';
    floater.style.fontFamily = 'var(--font-heading)';
    floater.style.fontSize = '0.8rem';
    floater.style.zIndex = '999';
    floater.style.opacity = '1';
    floater.style.transition = 'all 0.8s ease-out';
    
    floater.textContent = message;
    document.body.appendChild(floater);
    
    setTimeout(() => {
        floater.style.transform = 'translateY(-30px)';
        floater.style.opacity = '0';
    }, 100);
    
    setTimeout(() => {
        floater.remove();
    }, 900);
}

// Success Completion Popup Control
function showSuccessModal(questName, yieldText, rewardAmount) {
    document.getElementById('success-quest-title').textContent = questName;
    document.getElementById('success-yield').textContent = yieldText;
    document.getElementById('success-reward').textContent = `+${rewardAmount} EP`;
    
    const modal = document.getElementById('modal-success');
    modal.classList.add('open');
}

// Setup Dom Listeners and Event Handlers
function setupEventListeners() {
    // Sliders
    const timeSlider = document.getElementById('slider-time');
    timeSlider.addEventListener('input', (e) => {
        state.time = parseFloat(e.target.value);
        document.getElementById('val-time').textContent = formatTime(state.time);
        drawSimulation();
        drawPerformanceCharts();
    });
    
    const latSlider = document.getElementById('slider-latitude');
    latSlider.addEventListener('input', (e) => {
        state.latitude = parseInt(e.target.value);
        document.getElementById('val-latitude').textContent = `${state.latitude}° ${state.latitude >= 0 ? 'N' : 'S'}`;
        buildBaselineCurve();
        drawSimulation();
        drawPerformanceCharts();
    });
    
    const tiltSlider = document.getElementById('slider-tilt');
    tiltSlider.addEventListener('input', (e) => {
        state.tilt = parseInt(e.target.value);
        document.getElementById('val-tilt').textContent = `${state.tilt}°`;
        rebuildActiveCurve();
        drawSimulation();
        drawPerformanceCharts();
    });
    
    const azimuthSlider = document.getElementById('slider-azimuth');
    azimuthSlider.addEventListener('input', (e) => {
        state.azimuth = parseInt(e.target.value);
        let dir = 'South';
        if (state.azimuth === 0 || state.azimuth === 360) dir = 'North';
        else if (state.azimuth > 0 && state.azimuth < 90) dir = 'North-East';
        else if (state.azimuth === 90) dir = 'East';
        else if (state.azimuth > 90 && state.azimuth < 180) dir = 'South-East';
        else if (state.azimuth > 180 && state.azimuth < 270) dir = 'South-West';
        else if (state.azimuth === 270) dir = 'West';
        else if (state.azimuth > 270 && state.azimuth < 360) dir = 'North-West';
        
        document.getElementById('val-azimuth').textContent = `${state.azimuth}° (${dir})`;
        rebuildActiveCurve();
        drawSimulation();
        drawPerformanceCharts();
    });
    
    // Selects
    document.getElementById('select-season').addEventListener('change', (e) => {
        state.seasonDay = parseInt(e.target.value);
        buildBaselineCurve();
        drawSimulation();
        drawPerformanceCharts();
    });
    
    document.getElementById('select-ground').addEventListener('change', (e) => {
        state.groundType = e.target.value;
        state.albedo = ALBEDO_VALUES[state.groundType];
        buildBaselineCurve();
        drawSimulation();
        drawPerformanceCharts();
    });
    
    document.getElementById('select-time-speed').addEventListener('change', (e) => {
        state.timeSpeed = parseFloat(e.target.value);
    });
    
    // Play/Pause
    document.getElementById('btn-play').addEventListener('click', () => {
        state.isPlaying = true;
        document.getElementById('btn-play').classList.add('active');
        document.getElementById('btn-pause').classList.remove('active');
    });
    document.getElementById('btn-pause').addEventListener('click', () => {
        state.isPlaying = false;
        document.getElementById('btn-play').classList.remove('active');
        document.getElementById('btn-pause').classList.add('active');
    });
    
    // Tracking radios
    document.querySelectorAll('input[name="tracking-mode"]').forEach(radio => {
        radio.addEventListener('change', (e) => {
            state.trackingMode = e.target.value;
            
            // Disable manual angle adjustments if tracker active
            const anglesDiv = document.getElementById('fixed-angle-controls');
            if (state.trackingMode === 'fixed') {
                anglesDiv.classList.remove('hide');
            } else {
                anglesDiv.classList.add('hide');
            }
            
            rebuildActiveCurve();
            drawSimulation();
            drawPerformanceCharts();
        });
    });
    
    // Quest Cards click triggers
    document.querySelectorAll('.quest-card').forEach(card => {
        card.addEventListener('click', () => {
            const questId = card.getAttribute('data-quest-id');
            switchQuest(questId);
        });
    });
    
    // Upgrade click triggers
    document.querySelectorAll('.btn-buy').forEach(btn => {
        btn.addEventListener('click', () => {
            const upgradeKey = btn.getAttribute('data-upgrade');
            buyUpgrade(upgradeKey);
        });
    });
    
    // Academy Modal close/open
    document.getElementById('btn-show-academy').addEventListener('click', () => {
        document.getElementById('modal-academy').classList.add('open');
    });
    document.getElementById('btn-close-academy').addEventListener('click', () => {
        document.getElementById('modal-academy').classList.remove('open');
    });
    
    // Success Modal Close
    document.getElementById('btn-success-close').addEventListener('click', () => {
        document.getElementById('modal-success').classList.remove('open');
    });
    
    // Close modal when clicking backdrop
    document.querySelectorAll('.modal-backdrop').forEach(backdrop => {
        backdrop.addEventListener('click', (e) => {
            if (e.target === backdrop) backdrop.classList.remove('open');
        });
    });
}

function formatTime(val) {
    const hours = Math.floor(val);
    const minutes = Math.floor((val % 1) * 60);
    return `${hours.toString().padStart(2, '0')}:${minutes.toString().padStart(2, '0')}`;
}

// 6. MAIN SIMULATION TICK
function simulationLoop(timestamp) {
    if (!state.lastTimestamp) state.lastTimestamp = timestamp;
    const elapsedSeconds = (timestamp - state.lastTimestamp) / 1000;
    state.lastTimestamp = timestamp;
    
    if (state.isPlaying) {
        // Increment time based on speed setting
        const oldTime = state.time;
        state.time = (state.time + state.timeSpeed * elapsedSeconds) % 24;
        
        // Reset cumulative daily yield calculations at midnight transition
        if (state.time < oldTime) {
            state.dailyYield = 0.0;
        }
        
        // Sync time slider value
        document.getElementById('slider-time').value = state.time;
        document.getElementById('val-time').textContent = formatTime(state.time);
        
        // Accumulate energy generated in Wh -> kWh conversion
        // power (Watts) * delta hours = Watt-hours
        const timeDeltaHours = (state.time >= oldTime) ? (state.time - oldTime) : (state.time + 24 - oldTime);
        const incrementalYieldWh = state.currentPower * timeDeltaHours;
        const incrementalYieldKWh = incrementalYieldWh / 1000;
        
        state.dailyYield += incrementalYieldKWh;
        
        // Update reward currency in sandbox mode for energy generation increments
        if (state.activeQuest === 'sandbox') {
            addEnergyPoints(incrementalYieldKWh * 10); // 10 EP per kWh
        }
        
        // Check quest completion metrics
        checkQuestCompletion();
        
        // Sync yield meter
        document.getElementById('stat-yield').textContent = `${state.dailyYield.toFixed(2)} kWh`;
    }
    
    drawSimulation();
    drawPerformanceCharts();
    
    requestAnimationFrame(simulationLoop);
}

// Initialization Entrypoint
window.addEventListener('load', () => {
    // Initial scaling
    const simCanvas = document.getElementById('simulation-canvas');
    const simContainer = simCanvas.parentElement;
    const chartCanvas = document.getElementById('analytics-canvas');
    const chartContainer = chartCanvas.parentElement;
    
    resizeCanvas(simCanvas, simContainer);
    resizeCanvas(chartCanvas, chartContainer);
    
    // Bind listeners
    setupEventListeners();
    
    // Run curve calculations
    buildBaselineCurve();
    
    // Start loop
    document.getElementById('btn-play').classList.add('active');
    requestAnimationFrame(simulationLoop);
    
    // Adjust canvas sizes if window resizes
    window.addEventListener('resize', () => {
        resizeCanvas(simCanvas, simContainer);
        resizeCanvas(chartCanvas, chartContainer);
        drawSimulation();
        drawPerformanceCharts();
    });
});
