import './style.css';

// 1. IMPORTS
import { initializeApp } from "firebase/app";
import { getAuth, signInAnonymously, onAuthStateChanged, signOut } from "firebase/auth";
import { getFirestore, doc, setDoc, getDocs, collection, query, orderBy, limit } from "firebase/firestore";
import { Rive, Layout, Fit, Alignment } from "@rive-app/webgl2"; 

// 2. CONFIGURATION
const firebaseConfig = {
    apiKey: "AIzaSyBp5UaXuVAqMEiF3qZpiSuUndWOkX5erzA",
    authDomain: "triviatoss-d8d3e.firebaseapp.com",
    projectId: "triviatoss-d8d3e",
    storageBucket: "triviatoss-d8d3e.firebasestorage.app",
    messagingSenderId: "174860827969",
    appId: "1:174860827969:web:f2410831ac2fa1912df5c0",
    measurementId: "G-8H4BCYPKPZ"
};

const GOOGLE_SHEET_CSV_URL = "https://docs.google.com/spreadsheets/d/e/2PACX-1vQo1KQauTdfJQcXa01Ur8tiNEOoP2NQzFpQUMXaC9TNwpuOeDMG9NnyHatQLoHwWfVuwgihEwAAmNac/pub?output=csv";

// Initialize Firebase
const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);

// FOR DEVELOPMENT ONLY: Force logout on refresh so you can see the login screen every time.
// (Remove or comment out this line when you publish the final game!)
signOut(auth); 

// 3. GLOBAL STATE
const GameState = {
    currentUser: null,
    playerProfile: { username: '', house: '' },
    quizData: [],
    leaderboardData: [],
    currentQuestionIndex: 0, 
    isTransitioning: false,
    listenerAttached: false,
    riveInstance: null,
    viewModels: { main: null, quiz: null, leaderboard: null }
};

// 4. AUTH & UI LOGIC
const loginModal = document.getElementById('login-modal');

document.getElementById('btn-login').addEventListener('click', async () => {
    const usernameInput = document.getElementById('username').value.trim();
    const houseInput = document.getElementById('house-select').value;

    if(!usernameInput || !houseInput) {
        return alert("Please enter a username and select a house!");
    }

    GameState.playerProfile.username = usernameInput;
    GameState.playerProfile.house = houseInput;

    try {
        await signInAnonymously(auth);
    } catch (err) {
        console.error("Auth Error:", err);
        alert("Could not join game. Check console.");
    }
});

onAuthStateChanged(auth, async (user) => {
    if (user) {
        GameState.currentUser = user;
        loginModal.classList.add('hidden'); // Hide the UI
        
        // Save placeholder score to Firebase to reserve their spot
        if(GameState.playerProfile.username) {
            const userRef = doc(db, "users", user.uid);
            await setDoc(userRef, { 
                displayName: GameState.playerProfile.username, 
                house: GameState.playerProfile.house,
                score: 0, 
                updatedAt: new Date()
            }, { merge: true }); 
        }

        // Now start the actual game logic
        await initializeGame();
    } else {
        GameState.currentUser = null;
        loginModal.classList.remove('hidden');
    }
});

// 5. DATA FETCHING (Sheets & Firestore)
async function fetchQuizData() {
    try {
        const response = await fetch(GOOGLE_SHEET_CSV_URL);
        const csvText = await response.text();
        const rows = csvText.split('\n').map(row => row.split(','));
        rows.shift(); // Remove headers
        
        GameState.quizData = rows.map(row => ({
            number: row[0]?.trim(), 
            question: row[1]?.trim(),
            optionA: row[2]?.trim(), 
            optionB: row[3]?.trim(),
            optionC: row[4]?.trim(), 
            optionD: row[5]?.trim(),
            correctAnswer: row[6]?.trim()
        })).filter(q => q.question);
        
        console.log("Quiz Data Loaded:", GameState.quizData.length, "questions");
    } catch (e) { 
        console.error("Sheets Error:", e); 
    }
}

async function fetchLeaderboard() {
    try {
        const q = query(collection(db, "users"), orderBy("score", "desc"), limit(20));
        const querySnapshot = await getDocs(q);
        GameState.leaderboardData = [];
        querySnapshot.forEach((doc) => {
            GameState.leaderboardData.push({ id: doc.id, ...doc.data() });
        });
        console.log("Leaderboard Loaded:", GameState.leaderboardData.length, "players");
    } catch (error) {
        console.error("Error fetching leaderboard:", error);
    }
}

// 6. RIVE DATA BINDING
function bindLeaderboardData() {
    const lbVM = GameState.viewModels.leaderboard;
    if (!lbVM) return console.warn("Leaderboard ViewModel not found in state!");

    for (let i = 0; i < 20; i++) {
        const entryKey = `entry${(i + 1).toString().padStart(2, '0')}`;
        
        // Use the proper JS API: .viewModel()
        const entryVM = lbVM.viewModel ? lbVM.viewModel(entryKey) : null;

        if (entryVM) {
            const player = GameState.leaderboardData[i] || { displayName: "---", house: "", score: 0 };
            
            // Use the proper JS API: .string() and .number()
            if (entryVM.string("name")) entryVM.string("name").value = player.displayName;
            if (entryVM.string("house")) entryVM.string("house").value = player.house;
            if (entryVM.number("points")) entryVM.number("points").value = player.score;
            if (entryVM.number("position")) entryVM.number("position").value = i + 1;
        }
    }
    console.log("📊 Leaderboard Bound!");
}

function bindQuizData(questionIndex) {
    const quizVM = GameState.viewModels.quiz;
    const q = GameState.quizData[questionIndex];
    
    if (!quizVM || !q) return console.warn("Quiz ViewModel or Question Data missing!");

    // 1. Bind Question Text
    if (quizVM.string("questionTxt")) quizVM.string("questionTxt").value = q.question;
    
    // 2. Bind the 4 separate Answer Options
    if (quizVM.string("answerTxta")) quizVM.string("answerTxta").value = `A) ${q.optionA}`;
    if (quizVM.string("answerTxtb")) quizVM.string("answerTxtb").value = `B) ${q.optionB}`;
    if (quizVM.string("answerTxtc")) quizVM.string("answerTxtc").value = `C) ${q.optionC}`;
    if (quizVM.string("answerTxtd")) quizVM.string("answerTxtd").value = `D) ${q.optionD}`;
    
    // 3. Update Progress Counters
    if (quizVM.number("currentQuestion")) quizVM.number("currentQuestion").value = questionIndex + 1;
    if (quizVM.number("totalQuestions")) quizVM.number("totalQuestions").value = GameState.quizData.length;

    // 4. Safe Enum Setter (Handles different versions of the Rive JS API)
    const setRiveEnum = (vm, propName, val) => {
        const p = vm.enumerator ? vm.enumerator(propName) : (vm.enum ? vm.enum(propName) : null);
        if (p) p.value = val;
    };

    // Reset user choice for the new question
    setRiveEnum(quizVM, "answerChoice", "NotSet");

    // 5. Figure out correct Enum logic
    let correctEnum = 'A'; // Default fallback
    
    // Grab the value from the sheet and make it uppercase to be safe (e.g., 'd' becomes 'D')
    const sheetCorrectAnswer = q.correctAnswer.trim().toUpperCase();

    // Check if the sheet already just says A, B, C, or D
    if (['A', 'B', 'C', 'D'].includes(sheetCorrectAnswer)) {
        correctEnum = sheetCorrectAnswer;
    } else {
        // Fallback just in case you ever type the full text out in the sheet instead
        const sheetLower = q.correctAnswer.trim().toLowerCase();
        if (sheetLower === q.optionA.trim().toLowerCase()) correctEnum = 'A';
        else if (sheetLower === q.optionB.trim().toLowerCase()) correctEnum = 'B';
        else if (sheetLower === q.optionC.trim().toLowerCase()) correctEnum = 'C';
        else if (sheetLower === q.optionD.trim().toLowerCase()) correctEnum = 'D';
    }

    // Tell Rive which answer is the correct one
    setRiveEnum(quizVM, "correctAnswer", correctEnum);
}

// 7. INITIALIZATION (Background Rive & Foreground Game)
function initializeRiveBackground() {
    const canvas = document.getElementById('rive-canvas');
    GameState.riveInstance = new Rive({
        src: './triviatoss.riv', 
        canvas: canvas,
        artboard: 'MAIN', 
        stateMachines: 'State Machine 1',
        autoplay: true,
        autoBind: true, 
        layout: new Layout({ fit: Fit.Cover, alignment: Alignment.Center }),
        onLoad: () => {
            console.log("🎨 Rive loaded in background!");
            GameState.riveInstance.resizeDrawingSurfaceToCanvas();
        }
    });

    window.addEventListener('resize', () => {
        if (GameState.riveInstance) GameState.riveInstance.resizeDrawingSurfaceToCanvas();
    });
}

// --- GAME FLOW LOGIC ---
function advanceToNextQuestion() {
    GameState.currentQuestionIndex++; 
    
    if (GameState.currentQuestionIndex < GameState.quizData.length) {
        // Still have questions! Load the next one.
        bindQuizData(GameState.currentQuestionIndex);
    } else {
        // No questions left! The quiz is over.
        console.log("🎉 Quiz Complete! Game Over.");
        
        // Push the score to the database!
        saveFinalScore();
    }
}

// --- SCORE POSTING LOGIC ---
async function saveFinalScore() {
    // Safety check: make sure we have a logged-in user
    if (!GameState.currentUser) return;

    // 1. Scoop the final score out of Rive
    // (If your game uses "numberofPoints" instead of "score", change the string below!)
    const scoreProp = GameState.viewModels.main.number("score");
    const finalScore = scoreProp ? scoreProp.value : 0;

    console.log(`⏳ Saving final score: ${finalScore}...`);

    try {
        // 2. Push the score to Firebase
        const userRef = doc(db, "users", GameState.currentUser.uid);
        await setDoc(userRef, {
            score: finalScore,
            updatedAt: new Date()
        }, { merge: true });

        console.log("🏆 Score successfully saved to Firebase!");

        // 3. Refresh the leaderboard data and inject it back into Rive
        await fetchLeaderboard();
        bindLeaderboardData();
        console.log("📊 Final Leaderboard updated on screen!");

    } catch (error) {
        console.error("❌ Error saving score:", error);
    }
}



async function initializeGame() {
    await fetchQuizData();
    await fetchLeaderboard();
    
    if (!GameState.riveInstance || !GameState.riveInstance.viewModelInstance) {
        setTimeout(initializeGame, 200);
        return;
    }

    const mainVM = GameState.riveInstance.viewModelInstance;
    GameState.viewModels.main = mainVM;
    
    // --- EXTREME DEBUGGING ---
    console.log("🔍 MAIN VM METHODS:", Object.getPrototypeOf(mainVM));
    console.log("🔍 MAIN VM PROPERTIES LIST:");
    // This will print out exactly what Rive named your properties under the hood
    if (mainVM._propertiesWithCallbacks) {
        mainVM._propertiesWithCallbacks.forEach(p => console.log("   ->", p.name));
    }
    // -------------------------
    
    // Back to the correct JS Syntax!
    GameState.viewModels.quiz = mainVM.viewModel("propertyOfQuiz");
    GameState.viewModels.leaderboard = mainVM.viewModel("propertyOfLeaderboard");

    if (!GameState.viewModels.quiz) console.error("❌ Could not find 'propertyOfQuiz' - Is it exported?");
    if (!GameState.viewModels.leaderboard) console.error("❌ Could not find 'propertyOfLeaderboard' - Is it exported?");

    // ... inside initializeGame()

    bindLeaderboardData();
    bindQuizData(GameState.currentQuestionIndex); // Load the first question using our new tracker

    if (mainVM.number("score")) mainVM.number("score").value = 0;
    if (mainVM.number("numberofPoints")) mainVM.number("numberofPoints").value = 0;
    if (mainVM.number("numberOfThrows")) mainVM.number("numberOfThrows").value = 0;

    console.log("✅ Game successfully initialized and bound!");

// --- RIVE EVENT LISTENERS ---

    // Prevent attaching multiple listeners
    if (!GameState.listenerAttached) {
        GameState.riveInstance.on('riveevent', (event) => {
            
            // 1. Listen for the normal loop
            if (event.data && event.data.name === 'nextQuestion') {
                if (GameState.isTransitioning) return; 
                
                const quizVM = GameState.viewModels.quiz;
                const currentChoice = quizVM.enum ? quizVM.enum("answerChoice") : (quizVM.enumerator ? quizVM.enumerator("answerChoice") : null);

                if (!currentChoice || currentChoice.value === "NotSet") return; 

                GameState.isTransitioning = true; 
                console.log(`💥 Caught 'nextQuestion' Event! Loading Q${GameState.currentQuestionIndex + 2}...`);
                advanceToNextQuestion();

                setTimeout(() => { GameState.isTransitioning = false; }, 1000); 
            }

            // 2. THE NEW FIX: Listen for the Game Over signal!
            if (event.data && event.data.name === 'gameOver') {
                console.log("🎉 Caught 'gameOver' Event! The Quiz is complete.");
                saveFinalScore(); // Push the score to Firebase!
            }
        });
        
        GameState.listenerAttached = true;
    }
}

// 8. RUN IMMEDIATELY ON PAGE LOAD
initializeRiveBackground();
