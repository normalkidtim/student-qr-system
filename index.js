require('dotenv').config();
const express = require('express');
const QRCode = require('qrcode');
const nodemailer = require('nodemailer');
const sqlite3 = require('sqlite3').verbose();
const path = require('path');

const app = express();
app.use(express.urlencoded({ extended: true, limit: '10mb' }));
app.use(express.json({ limit: '10mb' }));

app.use(express.static(path.join(__dirname, 'public')));

const db = new sqlite3.Database('./school.db', (err) => {
  if (err) console.error('Database connection error:', err.message);
  else console.log('Connected to local SQLite database (school.db)');
});

db.serialize(() => {
  db.run(`
    CREATE TABLE IF NOT EXISTS students (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      parent_email TEXT NOT NULL UNIQUE,
      face_descriptor TEXT NOT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS attendance_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      student_id TEXT NOT NULL,
      timestamp DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY(student_id) REFERENCES students(id)
    )
  `);
});

const transporter = nodemailer.createTransport({
  service: process.env.EMAIL_SERVICE || 'gmail',
  auth: {
    user: process.env.EMAIL_USER || '',
    pass: process.env.EMAIL_PASS || ''
  }
});

async function sendNotificationEmail(toEmail, subject, text) {
  if (!process.env.EMAIL_USER || !process.env.EMAIL_PASS) {
    console.log(`\n[SIMULATED EMAIL] To: ${toEmail}\nSubject: ${subject}\nBody: ${text}\n`);
    return;
  }
  try {
    await transporter.sendMail({
      from: process.env.EMAIL_USER,
      to: toEmail,
      subject: subject,
      text: text
    });
    console.log(`\n[EMAIL DELIVERED] Sent to ${toEmail}\n`);
  } catch (err) {
    console.log(`\n[EMAIL NOTICE] Could not send live email: ${err.message}\n`);
  }
}

function euclideanDistance(arr1, arr2) {
  let sum = 0;
  for (let i = 0; i < arr1.length; i++) {
    const diff = arr1[i] - arr2[i];
    sum += diff * diff;
  }
  return Math.sqrt(sum);
}

// 1. Registration Page
app.get('/', (req, res) => {
  res.send(`
    <!DOCTYPE html>
    <html>
      <head>
        <title>Student Registration & Face Enrolment</title>
        <script src="https://cdn.jsdelivr.net/npm/@vladmandic/face-api/dist/face-api.js"></script>
        <style>
          body { font-family: Arial, sans-serif; padding: 30px; max-width: 480px; margin: auto; background: #f8f9fa; }
          .card { background: white; padding: 25px; border-radius: 8px; box-shadow: 0 2px 10px rgba(0,0,0,0.1); }
          input { width: 100%; padding: 10px; margin: 8px 0 16px; box-sizing: border-box; }
          video { width: 100%; max-width: 380px; border-radius: 8px; background: #000; margin-bottom: 10px; transform: scaleX(-1); }
          button { width: 100%; padding: 12px; background-color: #28a745; color: white; border: none; font-weight: bold; cursor: pointer; border-radius: 4px; margin-bottom: 10px; }
          .nav { margin-bottom: 20px; text-align: center; }
          a { color: #007bff; text-decoration: none; }
          .status { font-weight: bold; color: #007bff; margin-bottom: 10px; display: block; }
        </style>
      </head>
      <body>
        <div class="card">
          <div class="nav"><a href="/scan">Go to Single Camera Kiosk &rarr;</a> | <a href="/records">View Logs &rarr;</a></div>
          <h2>Student Face Registration</h2>
          
          <label>Student Full Name:</label>
          <input type="text" id="studentName" placeholder="e.g. Alex Smith" required>
          
          <label>Parent Email Address:</label>
          <input type="email" id="parentEmail" placeholder="e.g. parent@example.com" required>

          <label><strong>Capture Student Facial Descriptor:</strong></label>
          <video id="webcam" autoplay playsinline muted></video>
          
          <div id="statusMsg" class="status">Loading AI Biometric Models...</div>

          <button type="button" id="registerBtn" disabled>Capture Face & Complete Registration</button>
        </div>

        <script>
          const video = document.getElementById('webcam');
          const statusMsg = document.getElementById('statusMsg');
          const registerBtn = document.getElementById('registerBtn');
          let isModelLoaded = false;

          async function startCamera() {
            try {
              const stream = await navigator.mediaDevices.getUserMedia({ video: true });
              video.srcObject = stream;
            } catch (err) {
              statusMsg.style.color = '#dc3545';
              statusMsg.innerText = 'Camera permission blocked or unavailable.';
            }
          }

          async function initFaceAPI() {
            try {
              const MODEL_URL = '/models';
              await faceapi.nets.tinyFaceDetector.loadFromUri(MODEL_URL);
              await faceapi.nets.faceLandmark68Net.loadFromUri(MODEL_URL);
              await faceapi.nets.faceRecognitionNet.loadFromUri(MODEL_URL);
              isModelLoaded = true;
              statusMsg.style.color = '#28a745';
              statusMsg.innerText = 'AI Ready! Look at camera and click register.';
              registerBtn.disabled = false;
            } catch (err) {
              console.error(err);
              statusMsg.style.color = '#dc3545';
              statusMsg.innerText = 'Error loading AI models. Make sure model files are in public/models.';
            }
          }

          startCamera();
          initFaceAPI();

          registerBtn.addEventListener('click', async () => {
            const name = document.getElementById('studentName').value;
            const email = document.getElementById('parentEmail').value;

            if (!name || !email) {
              alert('Please enter name and parent email.');
              return;
            }

            statusMsg.style.color = '#007bff';
            statusMsg.innerText = 'Extracting facial profile... Keep looking at camera.';

            const detections = await faceapi.detectAllFaces(video, new faceapi.TinyFaceDetectorOptions({ inputSize: 320 }))
              .withFaceLandmarks()
              .withFaceDescriptors();

            if (!detections || detections.length === 0) {
              alert('No face clearly detected! Please align face in camera.');
              statusMsg.innerText = 'Registration failed. No face detected.';
              return;
            }

            let largestDetection = detections[0];
            detections.forEach(d => {
              const currentArea = d.detection.box.width * d.detection.box.height;
              const largestArea = largestDetection.detection.box.width * largestDetection.detection.box.height;
              if (currentArea > largestArea) {
                largestDetection = d;
              }
            });

            const faceDescriptor = Array.from(largestDetection.descriptor);

            const response = await fetch('/register', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ 
                studentName: name, 
                parentEmail: email, 
                faceDescriptor: JSON.stringify(faceDescriptor) 
              })
            });

            const result = await response.json();

            if (result.success) {
              document.body.innerHTML = result.html;
            } else {
              alert(result.message);
              statusMsg.style.color = '#dc3545';
              statusMsg.innerText = result.message;
            }
          });
        </script>
      </body>
    </html>
  `);
});

// 2. Registration Handler
app.post('/register', async (req, res) => {
  const { studentName, parentEmail, faceDescriptor } = req.body;

  let newDescriptor;
  try {
    newDescriptor = JSON.parse(faceDescriptor);
  } catch(e) {
    return res.status(400).json({ success: false, message: 'Invalid face descriptor payload.' });
  }

  db.all(`SELECT id, name, parent_email, face_descriptor FROM students`, [], async (err, rows) => {
    if (err) {
      return res.status(500).json({ success: false, message: 'Database query error: ' + err.message });
    }

    let existingStudent = null;
    rows.forEach(student => {
      try {
        const storedDescriptor = JSON.parse(student.face_descriptor);
        const distance = euclideanDistance(newDescriptor, storedDescriptor);
        if (distance < 0.65) {
          existingStudent = student;
        }
      } catch(e) {}
    });

    if (existingStudent) {
      return res.status(400).json({
        success: false,
        message: `REGISTRATION REJECTED: Face is already registered under student '${existingStudent.name}' (${existingStudent.id})!`
      });
    }

    const studentId = 'STU-' + Math.floor(1000 + Math.random() * 9000);

    db.run(
      `INSERT INTO students (id, name, parent_email, face_descriptor) VALUES (?, ?, ?, ?)`,
      [studentId, studentName, parentEmail, faceDescriptor],
      async function (err) {
        if (err) {
          if (err.message.includes('UNIQUE constraint failed')) {
            return res.status(400).json({ success: false, message: 'Parent email is already registered!' });
          }
          return res.status(500).json({ success: false, message: 'Database error: ' + err.message });
        }

        const payload = JSON.stringify({
          studentId: studentId,
          name: studentName,
          parentEmail: parentEmail
        });

        try {
          const qrCodeUrl = await QRCode.toDataURL(payload);

          await sendNotificationEmail(
            parentEmail,
            `Registration Confirmed: ${studentName}`,
            `Hello, your child ${studentName} (${studentId}) has been registered in the school system.`
          );

          const successHtml = `
            <!DOCTYPE html>
            <html>
              <head>
                <title>Registration Successful</title>
                <style>
                  body { font-family: Arial, sans-serif; text-align: center; padding: 40px; background: #f8f9fa; }
                  .card { background: white; max-width: 450px; margin: auto; padding: 30px; border-radius: 8px; box-shadow: 0 2px 10px rgba(0,0,0,0.1); }
                  img { margin: 20px 0; border: 1px solid #ddd; padding: 10px; border-radius: 8px; }
                  .notice { color: #155724; background-color: #d4edda; border: 1px solid #c3e6cb; padding: 10px; border-radius: 4px; }
                  a { color: #007bff; text-decoration: none; }
                </style>
              </head>
              <body>
                <div class="card">
                  <h2>Registration & Vector Profile Saved!</h2>
                  <div class="notice">Biometric facial descriptor calculated & stored in database!</div>
                  <p><strong>Student Name:</strong> ${studentName}</p>
                  <p><strong>Student ID:</strong> ${studentId}</p>
                  <p><strong>Parent Email:</strong> ${parentEmail}</p>
                  <h3>Student QR Code:</h3>
                  <img src="${qrCodeUrl}" alt="Student QR Code" />
                  <p><a href="/">Register Another</a> | <a href="/scan">Go to Single Camera Kiosk</a></p>
                </div>
              </body>
            </html>
          `;

          res.json({ success: true, html: successHtml });
        } catch (e) {
          res.status(500).json({ success: false, message: 'Error generating QR code.' });
        }
      }
    );
  });
});

// 3. Single Camera Integrated Kiosk
app.get('/scan', (req, res) => {
  res.send(`
    <!DOCTYPE html>
    <html>
      <head>
        <title>Single Camera Kiosk</title>
        <script src="https://cdn.jsdelivr.net/npm/@vladmandic/face-api/dist/face-api.js"></script>
        <script src="https://cdn.jsdelivr.net/npm/jsqr@1.4.0/dist/jsQR.js"></script>
        <style>
          body { font-family: Arial, sans-serif; text-align: center; padding: 20px; background-color: #f4f6f9; }
          .container { max-width: 500px; margin: auto; background: white; padding: 20px; border-radius: 8px; box-shadow: 0 4px 10px rgba(0,0,0,0.1); }
          video { width: 100%; max-width: 380px; border-radius: 8px; background: #000; transform: scaleX(-1); }
          .status { margin-top: 15px; padding: 15px; font-weight: bold; border-radius: 4px; font-size: 1.1em; }
          .scanning { background-color: #e2e3e5; color: #383d41; border: 1px solid #d6d8db; }
          .success { background-color: #d4edda; color: #155724; border: 1px solid #c3e6cb; }
          .error { background-color: #f8d7da; color: #721c24; border: 1px solid #f5c6cb; }
          .timer { color: #dc3545; font-size: 1.2em; font-weight: bold; margin-top: 10px; }
          a { color: #007bff; text-decoration: none; }
        </style>
      </head>
      <body>
        <div class="container">
          <h2>Integrated Single-Camera Kiosk</h2>
          <p><em>Position your face and show your QR code to the camera</em></p>
          
          <video id="webcam" autoplay playsinline muted></video>
          <canvas id="hiddenCanvas" style="display:none;"></canvas>

          <div id="statusBox" class="status scanning">Initializing Camera & AI...</div>
          <div id="timerBox" class="timer"></div>

          <p style="margin-top: 20px;"><a href="/">&leftarrow; Back to Registration</a> | <a href="/records">View Logs &rarr;</a></p>
        </div>

        <script>
          const video = document.getElementById('webcam');
          const canvas = document.getElementById('hiddenCanvas');
          const context = canvas.getContext('2d');
          const statusBox = document.getElementById('statusBox');
          const timerBox = document.getElementById('timerBox');
          
          let identifiedStudent = null;
          let isCheckingFace = false;
          let isProcessingCheckIn = false;
          let processInterval = null;
          let sessionTimeoutTimer = null;
          let countdownInterval = null;
          let secondsLeft = 10;
          let isModelsLoaded = false;

          async function startCamera() {
            try {
              const stream = await navigator.mediaDevices.getUserMedia({ video: { width: 640, height: 480 } });
              video.srcObject = stream;
            } catch (err) {
              statusBox.className = 'status error';
              statusBox.innerText = 'Camera access disabled or unavailable.';
            }
          }

          async function initFaceAPI() {
            try {
              const MODEL_URL = '/models';
              await faceapi.nets.tinyFaceDetector.loadFromUri(MODEL_URL);
              await faceapi.nets.faceLandmark68Net.loadFromUri(MODEL_URL);
              await faceapi.nets.faceRecognitionNet.loadFromUri(MODEL_URL);
              isModelsLoaded = true;
              statusBox.innerText = 'Ready! Looking for face and QR code...';
              processInterval = setInterval(processCameraFrame, 1000);
            } catch (err) {
              console.error(err);
              statusBox.className = 'status error';
              statusBox.innerText = 'Error loading AI models.';
            }
          }

          startCamera();
          initFaceAPI();

          async function processCameraFrame() {
            if (isProcessingCheckIn) return;

            canvas.width = video.videoWidth || 640;
            canvas.height = video.videoHeight || 480;
            context.drawImage(video, 0, 0, canvas.width, canvas.height);

            // 1. Scan for QR Code on single camera frame
            const imageData = context.getImageData(0, 0, canvas.width, canvas.height);
            const qrCode = jsQR(imageData.data, imageData.width, imageData.height);

            // 2. Scan for Face if not identified yet
            if (!identifiedStudent && !isCheckingFace) {
              isCheckingFace = true;

              const detections = await faceapi.detectAllFaces(video, new faceapi.TinyFaceDetectorOptions({ inputSize: 320 }))
                .withFaceLandmarks()
                .withFaceDescriptors();

              if (!detections || detections.length === 0) {
                statusBox.className = 'status error';
                statusBox.innerText = 'No face detected in camera frame.';
                isCheckingFace = false;
                return;
              }

              let mainFace = detections[0];
              detections.forEach(d => {
                const currentArea = d.detection.box.width * d.detection.box.height;
                const mainArea = mainFace.detection.box.width * mainFace.detection.box.height;
                if (currentArea > mainArea) {
                  mainFace = d;
                }
              });

              const liveDescriptor = Array.from(mainFace.descriptor);

              try {
                const response = await fetch('/identify-face', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ faceDescriptor: liveDescriptor })
                });

                const result = await response.json();

                if (result.success) {
                  identifiedStudent = result.student;
                  statusBox.className = 'status success';
                  statusBox.innerText = 'Match Found: ' + result.student.name + ' (' + result.student.id + ')! Hold up your QR code now.';
                  startSessionExpiryTimer();
                } else {
                  statusBox.className = 'status error';
                  statusBox.innerText = result.message;
                }
              } catch(e) {}

              isCheckingFace = false;
            }

            // 3. Process Check-In if QR code is detected after face identification
            if (identifiedStudent && qrCode && qrCode.data) {
              isProcessingCheckIn = true;
              stopAllTimers();

              try {
                const studentData = JSON.parse(qrCode.data);

                const response = await fetch('/verify-attendance', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({
                    scannedQR: studentData,
                    identifiedStudentId: identifiedStudent.id
                  })
                });

                const result = await response.json();

                if (result.success) {
                  statusBox.className = 'status success';
                  statusBox.innerText = result.message;
                  setTimeout(() => { resetKiosk(); }, 2500);
                } else {
                  statusBox.className = 'status error';
                  statusBox.innerText = result.message;
                  setTimeout(() => { resetKiosk(); }, 3500);
                }
              } catch(e) {
                statusBox.className = 'status error';
                statusBox.innerText = 'Scanned QR code format is invalid!';
                setTimeout(() => { resetKiosk(); }, 3500);
              }
            }
          }

          function stopAllTimers() {
            if (countdownInterval) clearInterval(countdownInterval);
            if (sessionTimeoutTimer) clearTimeout(sessionTimeoutTimer);
            timerBox.innerText = '';
          }

          function startSessionExpiryTimer() {
            stopAllTimers();
            secondsLeft = 10;
            timerBox.innerText = 'Session expires in ' + secondsLeft + 's';

            countdownInterval = setInterval(() => {
              secondsLeft--;
              if (secondsLeft > 0) {
                timerBox.innerText = 'Session expires in ' + secondsLeft + 's';
              } else {
                clearInterval(countdownInterval);
              }
            }, 1000);

            sessionTimeoutTimer = setTimeout(() => {
              statusBox.className = 'status error';
              statusBox.innerText = 'SESSION EXPIRED: QR code not scanned in time. Resetting...';
              timerBox.innerText = '';
              setTimeout(() => { resetKiosk(); }, 2000);
            }, 10000);
          }

          function resetKiosk() {
            identifiedStudent = null;
            isCheckingFace = false;
            isProcessingCheckIn = false;
            stopAllTimers();
            statusBox.className = 'status scanning';
            statusBox.innerText = 'Ready for next student! Position face and scan QR.';
          }
        </script>
      </body>
    </html>
  `);
});

app.post('/identify-face', (req, res) => {
  const { faceDescriptor } = req.body;

  if (!faceDescriptor || faceDescriptor.length !== 128) {
    return res.status(400).json({ success: false, message: 'Invalid face descriptor format.' });
  }

  db.all(`SELECT id, name, parent_email, face_descriptor FROM students`, [], (err, rows) => {
    if (err || rows.length === 0) {
      return res.status(404).json({ success: false, message: 'UNREGISTERED FACE: Face does not match any student record.' });
    }

    let bestMatch = null;
    let lowestDistance = 1.0;

    rows.forEach(student => {
      try {
        const storedDescriptor = JSON.parse(student.face_descriptor);
        const distance = euclideanDistance(faceDescriptor, storedDescriptor);

        if (distance < lowestDistance) {
          lowestDistance = distance;
          bestMatch = student;
        }
      } catch(e) {}
    });

    if (bestMatch && lowestDistance < 0.65) {
      return res.json({
        success: true,
        student: { id: bestMatch.id, name: bestMatch.name, parent_email: bestMatch.parent_email }
      });
    } else {
      return res.status(401).json({
        success: false,
        message: 'UNREGISTERED FACE: Face does not match any registered student!'
      });
    }
  });
});

app.post('/verify-attendance', (req, res) => {
  const { scannedQR, identifiedStudentId } = req.body;

  if (!scannedQR || !scannedQR.studentId) {
    return res.status(400).json({ success: false, message: 'Invalid QR payload.' });
  }

  if (scannedQR.studentId !== identifiedStudentId) {
    return res.status(403).json({
      success: false,
      message: `ACCESS DENIED: QR belongs to ${scannedQR.name} (${scannedQR.studentId}), but camera matched student ID (${identifiedStudentId})!`
    });
  }

  db.get(`SELECT * FROM students WHERE id = ?`, [identifiedStudentId], (err, student) => {
    if (err || !student) {
      return res.status(404).json({ success: false, message: 'Student ID not found in database.' });
    }

    db.run(`INSERT INTO attendance_logs (student_id) VALUES (?)`, [student.id], async function(err) {
      if (err) {
        return res.status(500).json({ success: false, message: 'Database log error.' });
      }

      const timestamp = new Date().toLocaleString();

      await sendNotificationEmail(
        student.parent_email,
        `Attendance Alert: ${student.name} Checked In`,
        `Your child ${student.name} has safely checked into school on ${timestamp}.`
      );

      return res.json({
        success: true,
        message: `Check-in Verified! ${student.name} (${student.id}) logged at ${timestamp}. Parent Notified!`
      });
    });
  });
});

app.get('/records', (req, res) => {
  const query = `
    SELECT attendance_logs.id, students.name, students.id as student_id, students.parent_email, attendance_logs.timestamp
    FROM attendance_logs
    JOIN students ON students.id = attendance_logs.student_id
    ORDER BY attendance_logs.timestamp DESC
  `;

  db.all(query, [], (err, rows) => {
    if (err) return res.status(500).send("Database error: " + err.message);

    let tableRows = rows.map(r => `
      <tr>
        <td style="padding: 8px; border: 1px solid #ddd;">${r.id}</td>
        <td style="padding: 8px; border: 1px solid #ddd;">${r.name}</td>
        <td style="padding: 8px; border: 1px solid #ddd;">${r.student_id}</td>
        <td style="padding: 8px; border: 1px solid #ddd;">${r.parent_email}</td>
        <td style="padding: 8px; border: 1px solid #ddd;">${r.timestamp}</td>
      </tr>
    `).join('');

    res.send(`
      <!DOCTYPE html>
      <html>
        <head>
          <title>Attendance Logs</title>
          <style>
            body { font-family: Arial, sans-serif; padding: 30px; background: #f8f9fa; }
            .container { max-width: 800px; margin: auto; background: white; padding: 20px; border-radius: 8px; box-shadow: 0 2px 10px rgba(0,0,0,0.1); }
            table { width: 100%; border-collapse: collapse; margin-top: 15px; }
            th { background-color: #007bff; color: white; padding: 10px; border: 1px solid #ddd; }
            a { color: #007bff; text-decoration: none; }
          </style>
        </head>
        <body>
          <div class="container">
            <h2>Saved Attendance Database Records</h2>
            <p><a href="/">&leftarrow; Back to Registration</a> | <a href="/scan">Go to Single Camera Kiosk &rarr;</a></p>
            <table>
              <thead>
                <tr>
                  <th>Log ID</th>
                  <th>Student Name</th>
                  <th>Student ID</th>
                  <th>Parent Email</th>
                  <th>Check-In Timestamp</th>
                </tr>
              </thead>
              <tbody>
                ${tableRows.length > 0 ? tableRows : '<tr><td colspan="5" style="text-align:center; padding: 15px;">No attendance records found yet.</td></tr>'}
              </tbody>
            </table>
          </div>
        </body>
      </html>
    `);
  });
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`Server is running at http://localhost:${PORT}`);
});