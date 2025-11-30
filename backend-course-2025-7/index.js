require('dotenv').config();
const fs = require('fs');
const path = require('path');
const { program } = require('commander');
const express = require('express');
const multer = require('multer');
const bodyParser = require('body-parser');
const swaggerUi = require('swagger-ui-express');
const swaggerSpec = require('./swaggerDef');
const { Client } = require('pg'); 

program
    .name(`inventory-service`)
    .description('Сервіс для управління інвентарем')
    .version('1.0.0')
 
    .option('-p, --port <number>', 'Порт для запуску сервера', parseInt)
    .option('-c, --cache <path>', 'Шлях до директорії кешу')
    .option('-h, --host <string>', 'Хост для сервера');

program.parse(process.argv);
const options = program.opts();

const PORT = options.port || process.env.PORT || 3000;
const HOST = '0.0.0.0'; 
const rawCachePath = options.cache || process.env.CACHE_DIR || './cache';
const cacheDir = path.resolve(rawCachePath);


if (!fs.existsSync(cacheDir)) {
    console.log(`Директорія кешу '${cacheDir}' не існує. Створюю...`);
    try {
        fs.mkdirSync(cacheDir, { recursive: true });
        console.log(`Директорія кешу '${cacheDir}' створена успішно.`);
    } catch (err) {
        console.error('Не вдалося створити директорію кешу:', err.message);
        process.exit(1);
    }
} else {
    console.log(`Директорія кешу '${cacheDir}' вже існує.`);
}

console.log('--- Налаштування запуску ---');
console.log(`  Порт: ${PORT}`);
console.log(`  Хост: ${HOST}`);
console.log(`  Кеш:  ${cacheDir}`);


const dbClient = new Client({
    host: process.env.DB_HOST,
    port: process.env.DB_PORT,
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME,
});

dbClient.connect()
    .then(() => console.log('Успішне з\'єднання з PostgreSQL'))
    .catch(err => console.error('Помилка підключення до БД:', err.message));


const app = express();

app.use(bodyParser.urlencoded({ extended: true }));
app.use(bodyParser.json());

const storage = multer.diskStorage({
    destination: (req, file, cb) => {
        const photosDir = path.join(cacheDir, 'photos');
        if (!fs.existsSync(photosDir)) {
            fs.mkdirSync(photosDir, { recursive: true });
        }
        cb(null, photosDir);
    },
    filename: (req, file, cb) => {
        const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
        cb(null, file.fieldname + '-' + uniqueSuffix + path.extname(file.originalname));
    }
});

const upload = multer({ storage: storage });

/**
 * @swagger
 * /:
 *   get:
 *     summary: Перевірка стану сервера
 *     tags: [Inventory]
 */
app.get('/', (req, res) => {
    res.send(`<h1>Inventory Service (Docker + DB)</h1><p>Сервер працює!</p><p><a href="/api-docs">Swagger Documentation</a></p>`);
});


app.get('/db-check', async (req, res) => {
    try {
        const result = await dbClient.query('SELECT NOW()');
        res.json({ status: 'ok', db_time: result.rows[0].now });
    } catch (err) {
        res.status(500).json({ status: 'error', message: err.message });
    }
});

/**
 * @swagger
 * /RegisterForm.html:
 *   get:
 *     summary: Отримати HTML-форму
 */
app.get('/RegisterForm.html', (req, res) => {
  const filePath = path.join(__dirname, 'RegisterForm.html'); 
  fs.readFile(filePath, 'utf8', (err, data) => {
    if (err) {
      if (err.code === 'ENOENT') { 
          res.status(404).send('RegisterForm.html не знайдено');
      } else {
          res.status(500).send('Помилка сервера');
      }
      return;
    }
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(data);
  });
});

app.get('/SearchForm.html', (req, res) => {
  const filePath = path.join(__dirname, 'SearchForm.html');
  fs.readFile(filePath, 'utf8', (err, data) => {
    if (err) {
       if (err.code === 'ENOENT') { 
          res.status(404).send('SearchForm.html не знайдено');
      } else {
          res.status(500).send('Помилка сервера');
      }
      return;
    }
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(data);
  });
});



/**
 * @swagger
 * /register:
 *   post:
 *     summary: Зареєструвати пристрій
 */
app.post('/register', upload.single('photo'), (req, res) => {
    const { inventory_name, description } = req.body;
    const photoFile = req.file;
   
    if (!inventory_name) {
        return res.status(400).send('Bad Request: Ім\'я речі (inventory_name) є обов\'язковим.');
    }
  
    const itemId = Date.now().toString(); 

    const itemData = { 
        ID: itemId,
        inventory_name: inventory_name,
        description: description || '',
        photo_path: photoFile ? photoFile.filename : null,
        photo_url: photoFile ? `/inventory/${itemId}/photo` : null
    };

    const itemFilePath = path.join(cacheDir, `${itemId}.json`);
    fs.writeFile(itemFilePath, JSON.stringify(itemData, null, 2), (err) => {
        if (err) {
            console.error(`Помилка при збереженні:`, err.message);
            return res.status(500).send('Помилка сервера.');
        }
        console.log(`Пристрій з ID ${itemId} успішно зареєстровано.`);
        res.status(201).json(itemData);
    });
});

/**
 * @swagger
 * /inventory:
 *   get:
 *     summary: Отримати список
 */
app.get('/inventory', (req, res) => {
    const Inventory_Items = [];
    fs.readdir(cacheDir, (err, files) => {
        if (err) return res.status(500).send('Помилка сервера.');

        const jsonFiles = files.filter(file => path.extname(file) === '.json');
        if (jsonFiles.length === 0) return res.status(200).json([]);
         
        let filesProcessed = 0;
        jsonFiles.forEach(file => {
            const filePath = path.join(cacheDir, file);
            fs.readFile(filePath, 'utf8', (readErr, data) => {
                filesProcessed++;
                if (!readErr) {
                    try {
                        Inventory_Items.push(JSON.parse(data));
                    } catch (e) {}   
                }
                if (filesProcessed === jsonFiles.length) {
                    res.status(200).json(Inventory_Items);
                }
            });
        });
    });
});

/**
 * @swagger
 * /inventory/{id}:
 *   get:
 *     summary: Отримати пристрій за ID
 */
app.get(`/inventory/:id`, (req, res) => {
    const itemId = req.params.id;
    const itemFilePath = path.join(cacheDir, `${itemId}.json`);
    fs.readFile(itemFilePath, 'utf8', (err, data) => {
        if (err) {
            if (err.code === 'ENOENT') return res.status(404).send('Елемент не знайдено.');
            return res.status(500).send('Помилка сервера.');
        }
        try {
            res.status(200).json(JSON.parse(data));
        } catch (e) {
            res.status(500).send('Помилка даних.');
        }
    });
});

app.get('/inventory/:id/photo', (req, res) => {
    const itemId = req.params.id;
    const itemFilePath = path.join(cacheDir, `${itemId}.json`);
    fs.readFile(itemFilePath, 'utf8', (err, data) => {
        if (err) return res.status(404).send('Елемент не знайдено.');
        try {
            const item = JSON.parse(data);
            if (!item.photo_path) return res.status(404).send('Фото не знайдено.');
            
            const photoFilePath = path.join(cacheDir, 'photos', item.photo_path);
            if(fs.existsSync(photoFilePath)) {
                res.sendFile(photoFilePath);
            } else {
                res.status(404).send('Фото фізично відсутнє.');
            }
        } catch (e) {
            res.status(500).send('Помилка.');
        }
    });
});

/**
 * @swagger
 * /inventory/{id}:
 *   put:
 *     summary: Оновити пристрій
 */
app.put('/inventory/:id', (req, res) => {
    const itemId = req.params.id;
    const itemFilePath = path.join(cacheDir, `${itemId}.json`);

    fs.readFile(itemFilePath, 'utf8', (err, data) => {
        if (err) {
            if (err.code === 'ENOENT') return res.status(404).send('Елемент не знайдено.');
            return res.status(500).send('Помилка сервера.');
        }

        try {
            let itemData = JSON.parse(data);
            const { inventory_name, description } = req.body;
            let updated = false;

            if (inventory_name !== undefined) {
                itemData.inventory_name = inventory_name;
                updated = true;
            }
            if (description !== undefined) {
                itemData.description = description;
                updated = true;
            }

            if (!updated && Object.keys(req.body).length > 0) {
                 return res.status(200).json(itemData);
            } else if (!updated) {
                return res.status(400).send('Bad Request');
            }

            fs.writeFile(itemFilePath, JSON.stringify(itemData, null, 2), (writeErr) => {
                if (writeErr) return res.status(500).send('Помилка збереження.');
                res.status(200).json(itemData);
            });

        } catch (e) {
            res.status(500).send('Помилка обробки.');
        }
    });
});

app.put('/inventory/:id/photo', upload.single('photo'), (req, res) => {
    const itemId = req.params.id;
    const itemFilePath = path.join(cacheDir, `${itemId}.json`);
    const newPhotoFile = req.file; 

    if (!newPhotoFile) return res.status(400).send('Файл не надано.');

    fs.readFile(itemFilePath, 'utf8', (err, data) => {
        if (err) return res.status(404).send('Елемент не знайдено.');

        try {
            let itemData = JSON.parse(data);
            // Видаляємо старе фото
            if (itemData.photo_path) {
                const oldPhotoPath = path.join(cacheDir, 'photos', itemData.photo_path);
                if(fs.existsSync(oldPhotoPath)) fs.unlinkSync(oldPhotoPath);
            }

            itemData.photo_path = newPhotoFile.filename;
            itemData.photo_url = `/inventory/${itemId}/photo`;

            fs.writeFile(itemFilePath, JSON.stringify(itemData, null, 2), (writeErr) => {
                if (writeErr) return res.status(500).send('Помилка збереження.');
                res.status(200).json(itemData);
            });
        } catch (e) {
            res.status(500).send('Помилка.');
        }
    });
}); 
   
app.delete('/inventory/:id', (req, res) => {
    const itemId = req.params.id;
    const itemFilePath = path.join(cacheDir, `${itemId}.json`);

    fs.readFile(itemFilePath, 'utf8', (err, data) => {
        if (err) return res.status(404).send('Елемент не знайдено.');
        try {
            let itemData = JSON.parse(data);
            if (itemData.photo_path) {
                const photoPath = path.join(cacheDir, 'photos', itemData.photo_path);
                if(fs.existsSync(photoPath)) fs.unlinkSync(photoPath);
            }
            fs.unlink(itemFilePath,(deleteErr) => {
                if (deleteErr) return res.status(500).send('Помилка видалення.');
                res.status(200).send('Видалено.');
            });
        } catch (e) {
            res.status(500).send('Помилка.');
        }   
    });
});

app.post(`/search`, (req, res) => {
    const itemid = req.body.id;
    const hasPhoto = req.body.has_photo === 'on' || req.body.has_photo === true;

    if (!itemid) return res.status(400).send('Не вказано ID.');
    
    const itemFilePath = path.join(cacheDir, `${itemid}.json`);
    fs.readFile(itemFilePath, 'utf8', (err, data) => {
        if (err) return res.status(404).send('Елемент не знайдено.');
        try {
            const itemData = JSON.parse(data);
            delete itemData.photo_path; 
            if (!(hasPhoto && itemData.photo_url)) { 
                delete itemData.photo_url;
            }
            res.status(200).json(itemData);
        } catch (e) {
            res.status(500).send('Помилка.');
        }
    });
});


app.use('/api-docs', swaggerUi.serve, swaggerUi.setup(swaggerSpec));


app.use((req, res, next) => {
    if (!['GET', 'POST', 'PUT', 'DELETE'].includes(req.method)) {
        return res.status(405).send('Метод не дозволений');
    }
    next();
});


app.listen(PORT, HOST, () => {
    console.log(`Server is running on port ${PORT}`);
});