require('dotenv').config();
const express = require('express');
const cors = require('cors');
const path = require('path');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const { z } = require('zod');
const swaggerJsDoc = require('swagger-jsdoc');
const swaggerUi = require('swagger-ui-express');
const db = require('./db');
const SimulationEngine = require('./simulation');

const app = express();
app.use(cors());
app.use(express.json());

app.use((req, res, next) => {
    const start = Date.now();
    res.on('finish', () => {
        const duration = Date.now() - start;
        console.log(`[${new Date().toISOString()}] ${req.method} ${req.originalUrl} - Status: ${res.statusCode} (${duration}ms)`);
    });
    next();
});

app.get('/', (req, res) => {
    res.send(`
        <h1>BetBuddy API is running</h1>
        <p>This is the backend for the Bets Soccer application.</p>
        <p>Visit the <a href="/api-docs">API Documentation</a> to see available endpoints.</p>
    `);
});

async function awaitInit(req, res, next) {
    try {
        const timeout = new Promise((_, reject) => 
            setTimeout(() => reject(new Error("Timeout de inicialización")), 5000)
        );
        await Promise.race([sim.initialized, timeout]);
        next();
    } catch (err) {
        console.warn("⚠️ Solicitud procesada sin esperar inicialización completa:", err.message);
        next();
    }
}
app.use('/api', awaitInit);

const SECRET_KEY = process.env.JWT_SECRET || "mi_clave_secreta_por_defecto_cambiame";

function authenticateToken(req, res, next) {
    const authHeader = req.headers['authorization'];
    const token = authHeader && authHeader.split(' ')[1];

    if (!token) return res.status(401).json({ error: "Token no proporcionado" });

    jwt.verify(token, SECRET_KEY, (err, user) => {
        if (err) return res.status(403).json({ error: "Token inválido o expirado" });
        req.user = user;
        next();
    });
}

const swaggerOptions = {
    swaggerDefinition: {
        openapi: '3.0.0',
        info: {
            title: 'BetBuddy API',
            version: '1.0.0',
            description: 'API para la aplicación de apuestas deportivas BetBuddy',
        },
        servers: [
            { url: `http://localhost:3000` },
            { url: `https://bets-soccer-backend.vercel.app` }
        ],
    },
    apis: [
        path.join(__dirname, 'index.js'),
        path.join(__dirname, 'swagger-docs.js')
    ],
};

const swaggerDocs = swaggerJsDoc(swaggerOptions);

const swaggerUiOptions = {
    customCssUrl: 'https://cdnjs.cloudflare.com/ajax/libs/swagger-ui/5.0.0/swagger-ui.css',
    customJs: [
        'https://cdnjs.cloudflare.com/ajax/libs/swagger-ui/5.0.0/swagger-ui-bundle.js',
        'https://cdnjs.cloudflare.com/ajax/libs/swagger-ui/5.0.0/swagger-ui-standalone-preset.js'
    ]
};

app.use('/api-docs', swaggerUi.serve, swaggerUi.setup(swaggerDocs, swaggerUiOptions));

const sim = new SimulationEngine(null, null);

sim.initialized.then(() => {
    console.log("Simulación de liga inicializada con éxito.");
}).catch(err => {
    console.error("Error al inicializar la simulación:", err);
});

const registerSchema = z.object({
    username: z.string().min(3).max(20),
    email: z.string().email(),
    password: z.string().min(4)
});

const betSchema = z.object({
    userId: z.number().int().positive(),
    matchId: z.number().int().positive(),
    homeScore: z.number().int().min(0),
    awayScore: z.number().int().min(0)
});

app.post('/api/register', async (req, res) => {
    try {
        const result = registerSchema.safeParse(req.body);
        if (!result.success) {
            return res.status(400).json({ error: "Datos de registro inválidos", details: result.error.format() });
        }

        const { username, email, password } = result.data;

        const existingUser = sim.db.users.find(u => u.email === email);
        if (existingUser) {
            return res.status(400).json({ error: "El email ya está registrado" });
        }

        const hashedPassword = await bcrypt.hash(password, 10);

        let newUser;
        try {
            const newUserRes = await db.pool.query(
                'INSERT INTO users (username, email, password, points, avatar) VALUES ($1, $2, $3, $4, $5) RETURNING *',
                [username, email, hashedPassword, 0, "account_circle"]
            );
            
            const dbUser = newUserRes.rows[0];
            newUser = {
                id: dbUser.id,
                username: dbUser.username,
                email: dbUser.email,
                points: dbUser.points,
                avatar: dbUser.avatar
            };
        } catch (dbErr) {
            console.warn("⚠️ Error guardando en DB, usando memoria:", dbErr.message);
            newUser = {
                id: Date.now(),
                username,
                email,
                points: 0,
                avatar: "account_circle"
            };
        }

        sim.db.users.push({ ...newUser, password: hashedPassword });

        const token = jwt.sign({ id: newUser.id }, SECRET_KEY);
        res.json({ token, user: newUser });
    } catch (error) {
        console.error("Error en registro:", error);
        res.status(500).json({ error: "Error al registrar usuario" });
    }
});

app.post('/api/login', async (req, res) => {
    try {
        const { email, password } = req.body;
        
        let user = sim.db.users.find(u => u.email === email);

        if (!user) {
            const result = await db.query('SELECT * FROM users WHERE email = $1', [email]);
            user = result.rows[0];
        }

        if (!user || !(await bcrypt.compare(password, user.password))) {
            return res.status(401).json({ error: "Credenciales inválidas" });
        }

        const token = jwt.sign({ id: user.id }, SECRET_KEY);

        const userResponse = {
            id: user.id,
            username: user.username,
            email: user.email,
            points: user.points,
            avatar: user.avatar
        };

        res.json({ token, user: userResponse });
    } catch (error) {
        console.error("Error en login:", error);
        res.status(500).json({ error: "Error en el servidor" });
    }
});

app.get('/api/matches', async (req, res) => {

    res.json(sim.matches || []);
});

app.post('/api/bets', authenticateToken, async (req, res) => {
    try {
        const result = betSchema.safeParse(req.body);
        if (!result.success) {
            return res.status(400).json({ error: "Datos de apuesta inválidos", details: result.error.format() });
        }

        const { userId, matchId, homeScore, awayScore } = result.data;

        if (req.user.id !== userId) {
            return res.status(403).json({ error: "No tienes permiso para realizar esta apuesta" });
        }

        const match = sim.allMatches.find(m => m.id === matchId);
        if (!match) return res.status(404).json({ error: "Partido no encontrado" });
        if (match.status !== 'pending') return res.status(400).json({ error: "No se pueden realizar apuestas en partidos ya iniciados" });

        const betRes = await db.query(
            'INSERT INTO bets (user_id, match_id, home_score, away_score) VALUES ($1, $2, $3, $4) ON CONFLICT (user_id, match_id) DO UPDATE SET home_score = EXCLUDED.home_score, away_score = EXCLUDED.away_score RETURNING *',
            [userId, matchId, homeScore, awayScore]
        );

        const newBet = {
            id: betRes.rows[0].id,
            userId: betRes.rows[0].user_id,
            matchId: betRes.rows[0].match_id,
            homeScore: betRes.rows[0].home_score,
            awayScore: betRes.rows[0].away_score,
            pointsEarned: betRes.rows[0].points_earned || 0
        };

        const existingIdx = sim.db.bets.findIndex(b => Number(b.userId) === Number(userId) && Number(b.matchId) === Number(matchId));
        if (existingIdx !== -1) sim.db.bets[existingIdx] = newBet;
        else sim.db.bets.push(newBet);

        const notif = { id: Date.now(), userId, title: 'Apuesta Recibida', message: `Has apostado para el ${match.home} vs ${match.away}`, createdAt: new Date().toISOString() };
        await db.query('INSERT INTO notifications (id, user_id, title, message, created_at) VALUES ($1, $2, $3, $4, $5)', [notif.id, notif.userId, notif.title, notif.message, notif.createdAt]);
        sim.db.notifications.push(notif);

        res.json(newBet);
    } catch (error) {
        console.error("Error al procesar apuesta:", error);
        res.status(500).json({ error: "Error al guardar apuesta", message: error.message });
    }
});

app.get('/api/leaderboard', (req, res) => {
    const sortedUsers = [...sim.db.users]
        .map(u => ({ id: u.id, username: u.username, points: u.points, avatar: u.avatar }))
        .sort((a, b) => b.points - a.points);
    res.json(sortedUsers);
});

app.get('/api/matches', async (req, res) => {
    let matches = sim.allMatches.filter(m => m.jornada === sim.state.currentJornada);
    
    if (matches.length === 0 && sim.db.teams.length > 0) {
        console.warn("⚠️ No se encontraron partidos, generando mock de emergencia");
        matches = [
            { id: 1, jornada: 1, home: 'Real Madrid', away: 'FC Barcelona', homeScore: 0, awayScore: 0, status: 'live', minute: 45, time: new Date().toISOString(), league: 'La Liga' },
            { id: 2, jornada: 1, home: 'Atlético Madrid', away: 'Sevilla FC', homeScore: 1, awayScore: 0, status: 'live', minute: 20, time: new Date().toISOString(), league: 'La Liga' }
        ];
    }
    res.json(matches);
});

app.get('/api/matches/:id', (req, res) => {
    const id = parseInt(req.params.id);
    const match = sim.allMatches.find(m => m.id === id);
    if (!match) return res.status(404).json({ error: "Partido no encontrado" });
    res.json(match);
});

app.get('/api/league/standings', async (req, res) => {
    let standings = sim.getStandings();
    if (standings.length === 0 && sim.db.teams.length > 0) {
        standings = sim.db.teams.map(t => ({ ...t, pj:0, pg:0, pe:0, pp:0, gf:0, gc:0, pts:0 }));
    }
    res.json(standings);
});

app.get('/api/teams/:teamName/players', (req, res) => {
    const teamName = req.params.teamName;
    const players = sim.db.players.filter(p => p.team_name === teamName);
    res.json(players);
});

app.get('/api/players/top-scorers', (req, res) => {
    const topScorers = [...sim.db.players]
        .filter(p => p.goals > 0)
        .sort((a, b) => b.goals - a.goals)
        .slice(0, 10);
    res.json(topScorers);
});

app.get('/api/simulation/state', async (req, res) => {
    await sim.tick();
    res.json(sim.state);
});

app.get('/api/league/results/:jornada', async (req, res) => {
    await sim.tick();
    const jornada = parseInt(req.params.jornada);
    res.json(sim.allMatches.filter(m => m.jornada === jornada));
});

app.get('/api/bets/user/:userId', (req, res) => {
    const userId = parseInt(req.params.userId);
    const userBets = sim.db.bets.filter(b => Number(b.userId) === userId);
    const enrichedBets = userBets.map(bet => {
        const match = sim.allMatches.find(m => Number(m.id) === Number(bet.matchId));
        return {
            ...bet,
            match: match || null,
            pointsEarned: bet.pointsEarned || 0,
            status: match && match.status === 'finished' ? (bet.pointsEarned > 0 ? 'win' : 'loss') : 'pending'
        };
    });
    res.json(enrichedBets);
});

app.get('/api/matches/:id', (req, res) => {
    const match = sim.allMatches.find(m => m.id === parseInt(req.params.id));
    if (!match) return res.status(404).json({ error: "Partido no encontrado" });
    res.json(match);
});

app.put('/api/users/:id', async (req, res) => {
    try {
        const id = parseInt(req.params.id);
        const { username, avatar } = req.body;

        await db.query(
            'UPDATE users SET username = COALESCE($1, username), avatar = COALESCE($2, avatar) WHERE id = $3',
            [username, avatar, id]
        );

        const userIdx = sim.db.users.findIndex(u => u.id === id);
        if (userIdx !== -1) {
            if (username) sim.db.users[userIdx].username = username;
            if (avatar) sim.db.users[userIdx].avatar = avatar;
        }

        const updatedUser = sim.db.users.find(u => u.id === id);
        res.json(updatedUser);
    } catch (error) {
        res.status(500).json({ error: "Error al actualizar perfil" });
    }
});

app.get('/api/messages/:matchId', async (req, res, next) => {
    try {
        const matchId = parseInt(req.params.matchId);
        if (isNaN(matchId)) return res.status(400).json({ error: "ID de partido inválido" });
        const history = sim.db.messages.filter(m => m.matchId === matchId);
        res.json(history);
    } catch (error) {
        next(error);
    }
});

app.post('/api/messages', async (req, res, next) => {
    try {
        const { matchId, username, text } = req.body;
        if (!matchId || !username || !text || text.trim() === "") {
            return res.status(400).json({ error: "Datos faltantes o texto vacío" });
        }

        const newMessage = {
            match_id: parseInt(matchId),
            username: username,
            text: text,
            time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
        };

        await db.query('INSERT INTO messages (match_id, username, text, time) VALUES ($1, $2, $3, $4)',
            [newMessage.match_id, newMessage.username, newMessage.text, newMessage.time]);

        sim.db.messages.push({ ...newMessage, matchId: newMessage.match_id });
        res.json({ ...newMessage, matchId: newMessage.match_id });
    } catch (error) {
        next(error);
    }
});

app.use((err, req, res, next) => {
    console.error(`[Error] ${new Date().toISOString()}:`, err);
    res.status(err.status || 500).json({
        error: "Internal Server Error",
        message: process.env.NODE_ENV === 'production' ? "Algo salió mal" : err.message
    });
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
    console.log(`🚀 Servidor BetBuddy corriendo en http://localhost:${PORT}`);
});