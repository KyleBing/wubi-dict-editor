// Windows Squirrel 安装/更新时自动退出，避免重复启动
if (require('electron-squirrel-startup')) {
    require('electron').app.quit()
}

const {app, globalShortcut, BrowserWindow, Menu, ipcMain, shell, dialog, net, Notification, session} = require('electron')
const {exec} = require('child_process')
const fs = require('fs')
const os = require('os')
const url = require("url")
const path = require("path")
const {shakeDom, log, shakeDomFocus, dateFormatter, unicodeBase64Encode, unicodeBase64Decode} = require('./js/Utility')
const {
    resolveBaseURL,
    migrateBaseURL,
    IS_REQUEST_LOCAL,
    IS_IN_DEVELOP,
    CONFIG_FILE_PATH,
    CONFIG_FILE_NAME,
    DEFAULT_CONFIG,
    CONFIG_DICT_MAP_FILE_NAME,
    SYNC_MAX_WORD_COUNT
} = require('./js/Global')
const plist = require("plist")
const wubiApi = require("./js/wubiApi")
const { getRimeExecDir: resolveRimeExecDir, WEASEL_DEPLOYER, normalizeConfiguredExecDir } = require('./js/RimeExecResolver')

let mainWindow // 主窗口
let fileList = [] // 文件目录列表，用于移动词条

function createMainWindow() {
    let width = IS_IN_DEVELOP ? 1800 : 1250
    let height = 800
    mainWindow = new BrowserWindow({
        width,
        height,
        icon: __dirname + '/assets/img/appIcon/appIcon.ico', // windows icon
        // icon: __dirname + '/assets/appIcon/linux.png', // linux icon
        webPreferences: {
            nodeIntegration: true,
            contextIsolation: false
        }
    })

    if (IS_IN_DEVELOP) {
        mainWindow.webContents.openDevTools() // 打开调试窗口
    }

    mainWindow.loadURL(
        url.format({
            pathname: path.join(__dirname, './view/index/index.html'),
            protocol: "file:",
            slashes: true
        })
    )
    mainWindow.on('closed', function () {
        mainWindow = null
        if (configWindow) configWindow.close()
        if (toolWindow) toolWindow.close()
    })
    mainWindow.on('show', ()=> {
        console.log('main window:showed')
        mainWindow.send('MainWindow:onWindowShowed') // 向 vue 发送窗口显示的事件
    })

    // 保存词库到文件
    ipcMain.on('saveFile', (event, filename, yamlString) => {
        fs.writeFile(path.join(getRimeConfigDir(), filename), yamlString, {encoding: "utf8"}, err => {
            if (!err) {
                console.log('saveFileSuccess')
                // 旧配置没有这个字段时仍部署，和以前的保存行为一致。
                const savedConfig = readConfigFile()
                const deployAfterSave = !savedConfig || savedConfig.autoDeployOnSave !== false
                if (deployAfterSave) {
                    try {
                        applyRime()
                    } catch (err) {
                        console.log('获取程序目录失败')
                    }
                }
                mainWindow.webContents.send('saveFileSuccess', filename)
            }
        })
    })

    // 监听 window 的文件载入请求
    ipcMain.on('loadInitDictFile', event => {
        let config = readConfigFile()
        readFileFromConfigDir(config.initFileName)
    })

    // 监听载入主文件内容的请求
    ipcMain.on('loadDictFile', (event, filename) => {
        readFileFromConfigDir(filename)
    })

    // 监听载入次文件内容的请求
    ipcMain.on('MainWindow:LoadSecondDict', (event, filename) => {
        let filePath = path.join(getRimeConfigDir(), filename)
        fs.readFile(filePath, {encoding: 'utf-8'}, (err, res) => {
            if (err) {
                console.log(err)
            } else {
                mainWindow.webContents.send('setTargetDict', filename, filePath, res)
            }
        })
    })

    ipcMain.on('MainWindow:LoadPinyinDict', (event, filename) => {
        let filePath = path.join(getRimeConfigDir(), filename)
        fs.readFile(filePath, {encoding: 'utf-8'}, (err, res) => {
            if (err) {
                mainWindow.webContents.send('MainWindow:PinyinDictLoadError', err.message)
            } else {
                mainWindow.webContents.send('MainWindow:PinyinDictLoaded', filename, filePath, res)
            }
        })
    })

    // 监听载入主文件内容的请求
    ipcMain.on('loadMainDict', event => {
        let config = readConfigFile()
        let mainDictFileName = config.mainDictFileName || DEFAULT_CONFIG.mainDictFileName
        fs.readFile(path.join(getRimeConfigDir(), mainDictFileName), {encoding: 'utf-8'}, (err, res) => {
            if (err) {
                console.log(err)
            } else {
                mainWindow.webContents.send('setMainDict', path.join(getRimeConfigDir(), mainDictFileName), res)
            }
        })
    })

    // 外部打开当前码表文件
    ipcMain.on('openFileOutside', (event, filename) => {
        shell.openPath(path.join(getRimeConfigDir(), filename)).then(res => {
            console.log(res)
        }).catch(err => {
            console.log(err)
        })
    })
    ipcMain.on('GetFileList', event => {
        mainWindow.send('FileList', fileList)
    })

    // config 相关，载入配置文件内容
    ipcMain.on('MainWindow:RequestConfigFile', event => {
        let config = readConfigFile() // 没有配置文件时，返回 false
        if (config) { // 如果有配置文件
            mainWindow.send('MainWindow:ResponseConfigFile', config) // 向窗口发送 config 内容
        }
    })
    // 保存配置文件内容
    ipcMain.on('saveConfigFileFromMainWindow', (event, configString) => {
        writeConfigFile(configString, mainWindow)
    })

    // 响应所有请求 dictMap 的请求
    ipcMain.on('getDictMap', event => {
        let dictMapFilePath = path.join(getAppConfigDir(), CONFIG_DICT_MAP_FILE_NAME)
        let dictMapFileContent = readFileFromDisk(dictMapFilePath)
        if (dictMapFileContent) {
            if (mainWindow) mainWindow.send('setDictMap', dictMapFileContent, CONFIG_DICT_MAP_FILE_NAME, dictMapFilePath)
            if (toolWindow) toolWindow.send('setDictMap', dictMapFileContent, CONFIG_DICT_MAP_FILE_NAME, dictMapFilePath)
        } else {
            // 如果没有设置码表字典文件，使用默认配置目录中的码表文件作为字典文件
            let rimeWubiDefaultDictFilePath = path.join(getRimeConfigDir(), 'wubi86_jidian.dict.yaml')
            let originalDictFileContent = readFileFromDisk(rimeWubiDefaultDictFilePath)
            if (originalDictFileContent) {
                if (mainWindow) mainWindow.send('setDictMap', originalDictFileContent, CONFIG_DICT_MAP_FILE_NAME, dictMapFilePath)
                if (toolWindow) toolWindow.send('setDictMap', originalDictFileContent, CONFIG_DICT_MAP_FILE_NAME, dictMapFilePath)
            }
        }
    })

    // 保存选中词条到 plist 文件
    ipcMain.on('MainWindow:ExportSelectionToPlistFile', (event, wordsSelected) => {

        let wordsProcessed = wordsSelected.map(item => {
            return {
                phrase: item.word,
                shortcut: item.code
            }
        })
        let plistContentString = plist.build(wordsProcessed)
        let exportFilePath = path.join(os.homedir(), 'Desktop', 'wubi-jidian86-export.plist')

        fs.writeFile(
            exportFilePath,
            plistContentString,
            {encoding: 'utf-8'},
            err => {
                if (err) {
                    console.log(err)
                } else {
                    // notification
                    if (Notification.isSupported()) {
                        new Notification({
                            title: '已成功导出文件',
                            subtitle: `文件路径：${exportFilePath}`, // macOS
                            body: `文件路径：${exportFilePath}`
                        }).show()
                    }
                }
            })
    })


    // 获取线上词库：对比差异（不解包后自动合并）
    ipcMain.on('MainWindow:sync.get:COMPARE', (event, {fileName, userInfo}) => {
        getOnlineDictContent(fileName, userInfo)
            .then(res => {
                // 云端 content 已是 YAML 原文
                mainWindow.send('MainWindow:sync.get:COMPARE:SUCCESS', res)
            })
            .catch(err => {
                console.log(err)
                const message = (err && err.message) || (err && err.data && err.data.message) || '拉取云端词库失败'
                mainWindow.send('MainWindow:sync.get:COMPARE:FAIL', message)
            })
    })

    // 自动同步的基线快照，放在用户数据目录，不进 Rime 配置目录。
    function syncBaseFilePath(dictFilePath) {
        const dir = path.join(app.getPath('userData'), 'sync-base')
        fs.mkdirSync(dir, { recursive: true })
        const encoded = Buffer.from(String(dictFilePath || 'default')).toString('base64').replace(/\//g, '_')
        return path.join(dir, encoded + '.yaml')
    }
    ipcMain.handle('syncBase:load', (event, dictFilePath) => {
        const filePath = syncBaseFilePath(dictFilePath)
        if (!fs.existsSync(filePath)) return null
        return fs.readFileSync(filePath, { encoding: 'utf8' })
    })
    ipcMain.handle('syncBase:save', (event, dictFilePath, yaml) => {
        fs.writeFileSync(syncBaseFilePath(dictFilePath), yaml, { encoding: 'utf8' })
        return true
    })
    function syncRevisionFilePath(dictFilePath) {
        return syncBaseFilePath(dictFilePath) + '.rev'
    }
    ipcMain.handle('syncBase:loadRevision', (event, dictFilePath) => {
        const filePath = syncRevisionFilePath(dictFilePath)
        if (!fs.existsSync(filePath)) return 0
        const text = fs.readFileSync(filePath, { encoding: 'utf8' }).trim()
        const value = parseInt(text, 10)
        return Number.isFinite(value) ? value : 0
    })
    ipcMain.handle('syncBase:saveRevision', (event, dictFilePath, revision) => {
        fs.writeFileSync(syncRevisionFilePath(dictFilePath), String(revision), { encoding: 'utf8' })
        return true
    })

    ipcMain.on('MainWindow:sync.meta', (event, {fileName, userInfo}) => {
        let config = readConfigFile()
        wubiApi.dictMeta(userInfo, { title: fileName }, config.baseURL)
            .then(res => {
                persistRenewedUserToken(userInfo)
                mainWindow.send('MainWindow:sync.meta:SUCCESS', res)
            })
            .catch(err => {
                const message = (err && err.message) || '读取版本失败'
                mainWindow.send('MainWindow:sync.meta:FAIL', message)
            })
    })

    // 获取线上词库：增量同步本地词库
    ipcMain.on('MainWindow:sync.get:INCREASE', (event, {fileName, userInfo}) => {
        getOnlineDictContent(fileName, userInfo)
            .then(res => {
                mainWindow.send('MainWindow:sync.get:INCREASE:SUCCESS', res)
            })
            .catch(err => {
                console.log(err)
                const message = (err && err.message) || '拉取云端词库失败'
                mainWindow.send('MainWindow:sync.get:INCREASE:FAIL', message)
            })
    })
    // 获取线上词库：覆盖本地词库
    ipcMain.on('MainWindow:sync.get:OVERWRITE', (event, {fileName, userInfo}) => {
        getOnlineDictContent(fileName, userInfo)
            .then(res => {
                mainWindow.send('MainWindow:sync.get:OVERWRITE:SUCCESS', res)
            })
            .catch(err => {
                console.log(err)
            })
    })

    function getOnlineDictContent(dictName, userInfo) {
        let config = readConfigFile() // 没有配置文件时，返回 false
        return wubiApi.pullDictFileContent(userInfo,{
            title: dictName,
        }, config.baseURL)
            .then(res => {
                // 主进程收到的 userInfo 是 IPC 拷贝，续签后需写回配置
                persistRenewedUserToken(userInfo)
                return res
            })
    }

    // 保存至线上词库，如果存在覆盖它
    ipcMain.on('MainWindow:sync.save', (event, {fileName, fileContentYaml, wordCount, userInfo, baseRevision}) => {
        console.log('MainWindow:sync.save', fileName)
        let config = readConfigFile() // 没有配置文件时，返回 false
        const charCount = [...(fileContentYaml || '')].length
        const push = (maxChars) => {
            if (charCount >= maxChars) {
                mainWindow.send('MainWindow:sync.save:FAIL', `同步内容超过 ${maxChars} 字`)
                return
            }
            console.log('config: ', config)
            const payload = {
                title: fileName,
                content: fileContentYaml, // 原文上传，服务端按 utf8mb4 存储
                contentSize: charCount,
                wordCount: wordCount,
            }
            // 自动同步带上合并时所基于的版本；手动覆盖不带，服务端整份写入。
            if (Number.isFinite(baseRevision)) {
                payload.baseRevision = baseRevision
            }
            wubiApi
                .pushDictFileContent(userInfo, payload, config.baseURL)
                .then(res => {
                    persistRenewedUserToken(userInfo)
                    mainWindow.send('MainWindow:sync.save:SUCCESS', res.data)
                })
                .catch(err => {
                    if (err && err.data && err.data.conflict) {
                        mainWindow.send('MainWindow:sync.save:CONFLICT', err.data)
                        return
                    }
                    const message = (err && err.message) || '上传失败'
                    mainWindow.send('MainWindow:sync.save:FAIL', message)
                    console.log(err)
                })
        }
        wubiApi.getSystemConfig(config && config.baseURL)
            .then(res => {
                const n = res && res.data && Number(res.data.dict_sync_max_chars)
                push(n > 0 ? n : SYNC_MAX_WORD_COUNT)
            })
            .catch(() => push(SYNC_MAX_WORD_COUNT))
    })


    // 载入文件内容
    ipcMain.on('MainWindow:LoadFile', (event, fileName) => {
        readFileFromConfigDir(fileName, mainWindow)
    })
    // 载入文件内容
    ipcMain.on('MainWindow:ApplyRime', event => {
        const result = applyRime()
        if (mainWindow) {
            mainWindow.send('MainWindow:ApplyRime:Result', result)
        }
    })
    // 在所有可解析词库中搜索同编码词条
    ipcMain.on('MainWindow:SearchSameCode', (event, code) => {
        searchSameCodeInAllDicts(code).then(results => {
            if (!event.sender.isDestroyed()) {
                event.sender.send('MainWindow:SearchSameCode:Result', code, results)
            }
        }).catch(err => {
            console.log(err)
            if (!event.sender.isDestroyed()) {
                event.sender.send('MainWindow:SearchSameCode:Result', code, [])
            }
        })
    })
}

let toolWindow

function showToolWindow() {
    let width = IS_IN_DEVELOP ? 1400 : 1000
    let height = IS_IN_DEVELOP ? 600 : 600
    toolWindow = new BrowserWindow({
        width,
        height,
        icon: __dirname + '/assets/img/appIcon/appIcon.ico', // windows icon
        webPreferences: {
            nodeIntegration: true,
            contextIsolation: false
        }
    })

    if (IS_IN_DEVELOP) {
        toolWindow.webContents.openDevTools() // 打开调试窗口
    }

    toolWindow.loadURL(
        url.format({
            pathname: path.join(__dirname, 'view/tool/tool.html'),
            protocol: "file:",
            slashes: true
        })
    )
    toolWindow.on('closed', function () {
        let listeners = [
            'ToolWindow:RequestConfigFile',
            'ToolWindow:chooseDictFile',
            'ToolWindow:SaveFile',
            'ToolWindow:loadFileContent',
            'ToolWindow:openFileOutside',
            'ToolWindow:GetFileList',
            'ToolWindow:LoadTargetDict'
        ]
        listeners.forEach(item => {
            ipcMain.removeAllListeners(item)
        })
        toolWindow = null
        if (mainWindow) mainWindow.show()
    })


    // 保存选中词条到 plist 文件
    ipcMain.on('ToolWindow:ExportSelectionToPlistFile', (event, wordsSelected) => {

        let wordsProcessed = wordsSelected.map(item => {
            return {
                phrase: item.word,
                shortcut: item.code
            }
        })
        let plistContentString = plist.build(wordsProcessed)
        let exportFilePath = path.join(os.homedir(), 'Desktop', 'wubi-jidian86-export.plist')

        fs.writeFile(
            exportFilePath,
            plistContentString,
            {encoding: 'utf-8'},
            err => {
                if (err) {
                    console.log(err)
                } else {
                    // notification
                    if (Notification.isSupported()) {
                        new Notification({
                            title: '已成功导出文件',
                            subtitle: `文件路径：${exportFilePath}`, // macOS
                            body: `文件路径：${exportFilePath}`
                        }).show()
                    }
                }
            })
    })


    // 选取码表文件目录
    ipcMain.on('ToolWindow:chooseDictFile', event => {
        let dictFilePath = dialog.showOpenDialogSync(toolWindow, {
            defaultPath: getRimeConfigDir(),
            filters: [
                {name: 'Text', extensions: ['text', 'txt', 'yaml']},
            ],
            properties: ['openFile', 'showHiddenFiles'],
        })
        console.log(dictFilePath)
        if (dictFilePath) {
            readFileFromDiskAndResponse(dictFilePath[0], toolWindow)
        }
    })

    // 监听载入主文件内容的请求
    ipcMain.on('ToolWindow:loadMainDict', event => {
        let mainDictFileName = 'wubi86_jidian.dict.yaml'
        fs.readFile(path.join(getRimeConfigDir(), mainDictFileName), {encoding: 'utf-8'}, (err, res) => {
            if (err) {
                console.log(err)
            } else {
                toolWindow.webContents.send('ToolWindow:setMainDict', path.join(getRimeConfigDir(), mainDictFileName), res)
            }
        })
    })

    // 保存词库到文件
    ipcMain.on('ToolWindow:SaveFile', (event, filePath, fileConentString) => {
        fs.writeFile(filePath, fileConentString, {encoding: "utf8"}, err => {
            if (!err) {
                console.log('saveFileSuccess')
                // applyRime() // 部署
                toolWindow.webContents.send('saveFileSuccess')
            }
        })
    })

    // 监听 window 的文件载入请求
    ipcMain.on('ToolWindow:loadFileContent', (event, filePath) => {
        readFileFromDiskAndResponse(filePath, toolWindow)
    })

    // 外部打开当前码表文件
    ipcMain.on('ToolWindow:openFileOutside', (event, filename) => {
        shell.openPath(path.join(getRimeConfigDir(), filename)).then(res => {
            console.log(res)
        }).catch(err => {
            console.log(err)
        })
    })

    ipcMain.on('ToolWindow:GetFileList', event => {
        toolWindow.send('ToolWindow:FileList', fileList)
    })

    // 监听载入次文件内容的请求
    ipcMain.on('ToolWindow:LoadTargetDict', (event, filename) => {
        let filePath = path.join(getRimeConfigDir(), filename)
        fs.readFile(filePath, {encoding: 'utf-8'}, (err, res) => {
            if (err) {
                console.log(err)
            } else {
                toolWindow.webContents.send('ToolWindow:SetTargetDict', filename, filePath, res)
            }
        })
    })

    // config 相关
    ipcMain.on('ToolWindow:RequestConfigFile', event => {
        let config = readConfigFile() // 没有配置文件时，返回 false

        if (config) { // 如果有配置文件
            if (toolWindow) { // 如果有配置文件
                toolWindow.send('ToolWindow:ResponseConfigFile', config) // 向窗口发送 config 内容
            }
        }
    })
}


// 读取文件 从硬盘
function readFileFromDisk(filePath) {
    try {
        return fs.readFileSync(filePath, {encoding: 'utf-8'})
    } catch (e) {
        return false
    }
}

// 读取文件并回馈给指定窗口
function readFileFromDiskAndResponse(filePath, responseWindow) {
    let fileName = path.basename(filePath) // 获取文件名
    fs.readFile(filePath, {encoding: 'utf-8'}, (err, fileContent) => {
        if (!err && fileContent) {
            if (responseWindow && !responseWindow.isDestroyed()) {
                responseWindow.send('showFileContent', fileName, filePath, fileContent)
            }
        } else {
            console.log('读取文件错误')
        }
    })
}


let configWindow

function createConfigWindow() {
    let width = IS_IN_DEVELOP ? 1400 : 800
    let height = IS_IN_DEVELOP ? 600 : 600
    // TODO：打开配置窗口的时候，先创建配置文件夹，供后面保存配置文件和字典文件使用

    // 判断 config 文件夹是否存在
    let configDir = getAppConfigDir()
    console.log(configDir)
    if (!fs.existsSync(configDir)) {
        console.log('create config dir', configDir)
        fs.mkdirSync(configDir) // 创建目录

    }

    configWindow = new BrowserWindow({
        width,
        height,
        icon: __dirname + '/assets/img/appIcon/appIcon.ico', // windows icon
        webPreferences: {
            nodeIntegration: true,
            contextIsolation: false
        }
    })

    if (IS_IN_DEVELOP) {
        configWindow.webContents.openDevTools() // 打开调试窗口
    }


    configWindow.loadURL(
        url.format({
            pathname: path.join(__dirname, 'view/config/config.html'),
            protocol: "file:",
            slashes: true
        })
    )
    configWindow.on('closed', function () {
        let listeners = [
            'requestFileList',
            'ConfigWindow:RequestSaveConfig',
            'ConfigWindow:ChooseRimeHomeDir',
            'ConfigWindow:SetDictMapFile',
        ]
        listeners.forEach(item => {
            ipcMain.removeAllListeners(item)
        })
        configWindow = null
        if (toolWindow) toolWindow.show()
        if (mainWindow) mainWindow.show()
    })


    // 处理登录请求
    ipcMain.on('ConfigWindow:Login', (event, userInfo) => {
        // long_lived 缺省按勾选处理；设备名取本机 hostname，由主进程读取
        let requestData = {
            email: userInfo.email,
            password: userInfo.password,
            long_lived: !(userInfo && userInfo.longLived === false),
            client: 'wubi-dict-editor',
            device_name: os.hostname(),
        }

        let config = readConfigFile()

        // 1. 新建 net.request 请求（优先使用配置里的 baseURL）
        let baseURL = resolveBaseURL(config && config.baseURL)

        const request = net.request({
            headers: {
                'Content-Type': 'application/json',
            },
            method: 'POST',
            url: IS_REQUEST_LOCAL ?
                'http://localhost:3001/wubi/portal/user/login' :
                `${baseURL}user/login`
        })
        // 2. 通过 request.write() 方法，发送的 post 请求数据需要先进行序列化，变成纯文本的形式
        request.write(JSON.stringify(requestData))

        // 3. 处理返回结果
        request.on('response', response => {
            const statusCode = response.statusCode
            // 响应体可能分多个 chunk 到达，先拼接再解析，避免半截 JSON 解析失败
            let chunks = []
            response.on('data', res => chunks.push(Buffer.from(res)))
            response.on('end', () => {
                const body = Buffer.concat(chunks).toString('utf-8')
                let data = null
                try {
                    data = JSON.parse(body)
                } catch (err) {
                    // 地址写错时服务器会回 404 / 301 的纯文本，这里不能抛异常，否则主进程直接崩
                    console.log('登录响应不是 JSON', statusCode, body.slice(0, 200))
                }
                if (!data) {
                    data = {
                        success: false,
                        message: statusCode && statusCode !== 200
                            ? `登录接口不可用（HTTP ${statusCode}），请到「配置 → 同步」检查请求地址`
                            : '登录返回内容无法解析，请检查请求地址',
                        data: '',
                    }
                }
                if (configWindow) configWindow.send('ConfigWindow:ResponseLogin', data)
            })
        })

        // 网络层失败同样只提示，不让主进程抛出未捕获异常
        request.on('error', err => {
            console.log('登录请求失败', err)
            if (configWindow) {
                configWindow.send('ConfigWindow:ResponseLogin', {
                    success: false,
                    message: `登录请求失败：${(err && err.message) || err}`,
                    data: '',
                })
            }
        })

        // 4. 记得关闭请求
        request.end()


    })

    // 载入文件列表
    ipcMain.on('requestFileList', event => {
        configWindow.send('responseFileList', fileList)
    })

    // config 相关
    ipcMain.on('ConfigWindow:RequestConfigFile', event => {
        let config = readConfigFile() // 没有配置文件时，返回 false
        if (config) { // 如果有配置文件
            if (configWindow) { // 如果有配置文件
                configWindow.send('ConfigWindow:ResponseConfigFile', config) // 向窗口发送 config 内容
            }
        }
    })

    // 保存配置文件内容
    ipcMain.on('ConfigWindow:RequestSaveConfig', (event, configString) => {
        writeConfigFile(configString)
    })

    // 选取配置文件目录
    ipcMain.on('ConfigWindow:ChooseRimeHomeDir', event => {
        let rimeHomeDir = dialog.showOpenDialogSync(configWindow, {
            defaultPath: getRimeConfigDir(),
            properties: ['openDirectory', 'showHiddenFiles'],
        })
        if (rimeHomeDir) {
            configWindow.send('ConfigWindow:ChosenRimeHomeDir', rimeHomeDir)
        }
    })

    // 选取输入法程序目录
    ipcMain.on('ConfigWindow:ChooseRimeExecDir', event => {
        const config = readConfigFile()
        let rimeExecDir = dialog.showOpenDialogSync(configWindow, {
            defaultPath: getRimeExecDir(config && config.rimeExecDir) || os.homedir(),
            properties: ['openDirectory', 'showHiddenFiles'],
        })
        if (rimeExecDir && rimeExecDir[0]) {
            const normalized = normalizeConfiguredExecDir(rimeExecDir[0])
            if (normalized) {
                configWindow.send('ConfigWindow:ChosenRimeExecDir', [normalized])
            } else {
                configWindow.send('ConfigWindow:ChosenRimeExecDir:Invalid', '所选目录中未找到 WeaselDeployer.exe')
            }
        }
    })

    ipcMain.on('ConfigWindow:ResolveRimeExecDir', event => {
        const config = readConfigFile()
        const resolved = getRimeExecDir(config && config.rimeExecDir)
        configWindow.send('ConfigWindow:ResolvedRimeExecDir', {
            configured: (config && config.rimeExecDir) || '',
            resolved: resolved || '',
        })
    })

    // 选取编码字典文件
    ipcMain.on('ConfigWindow:SetDictMapFile', event => {
        // 获取文件码表文件路径，返回值为路径数组
        let dictMapPathArray = dialog.showOpenDialogSync(configWindow, {
            defaultPath: getRimeConfigDir(), // 默认为 Rime 配置文件目录
            filters: [
                {name: '码表文件', extensions: ['text', 'txt', 'yaml']},
            ],
            properties: ['openFile', 'showHiddenFiles'],
        })
        if (dictMapPathArray && dictMapPathArray.length > 0) {
            let filePath = dictMapPathArray[0]
            let fileName = path.basename(filePath) // 获取文件名
            let fileContent = readFileFromDisk(filePath)
            if (fileContent) {
                configWindow.send('ConfigWindow:ShowDictMapContent', fileName, filePath, fileContent)
            } else {
                log('读取码表字典文件错误')
            }
        }
    })

    // 保存 DictMap 文件
    ipcMain.on('ConfigWindow:SaveDictMapFile', (event, fileContentString) => {
        let configPath = getAppConfigDir()
        console.log(configPath)
        fs.writeFile(
            path.join(configPath, CONFIG_DICT_MAP_FILE_NAME),
            fileContentString,
            {encoding: 'utf-8'},
            err => {
                if (err) {
                    console.log(err)
                } else {
                    configWindow.send('ConfigWindow:SaveDictMapSuccess')
                }
            })
    })
}


// config 文件保存在 用户文件夹下 / CONFIG_FILE_PATH/CONFIG_FILE_NAME 文件中
function writeConfigFile(contentString) {
    let configPath = getAppConfigDir()
    fs.writeFile(
        path.join(configPath, CONFIG_FILE_NAME),
        contentString, {encoding: 'utf-8'},
        err => {
            if (err) {
                console.log(err)
            } else {
                // 配置保存成功后，向主窗口发送配置文件内容
                if (toolWindow) toolWindow.send('ToolWindow:ResponseConfigFile', JSON.parse(contentString)) // 向窗口发送 config 内容
                if (mainWindow) mainWindow.send('MainWindow:ResponseConfigFile', JSON.parse(contentString)) // 向窗口发送 config 内容
            }
        })
}

// 将续签 JWT 写回本地配置（主进程 API 用的是 IPC 拷贝的 userInfo）
function persistRenewedUserToken(userInfo) {
    if (!userInfo || !userInfo.token) {
        return
    }
    const config = readConfigFile()
    if (!config.userInfo || config.userInfo.token === userInfo.token) {
        return
    }
    config.userInfo.token = userInfo.token
    const contentString = JSON.stringify(config)
    writeConfigFile(contentString)
    // 配置窗也刷新，避免仍显示旧 token
    if (configWindow) {
        configWindow.send('ConfigWindow:ResponseConfigFile', JSON.parse(contentString))
    }
}

function readConfigFile() {
    let configPath = path.join(os.homedir(), CONFIG_FILE_PATH)
    try { // 捕获读取文件时的错误，如果有配置文件 返回其内容，如果没有，返回  false
        let result = fs.readFileSync(path.join(configPath, CONFIG_FILE_NAME), {encoding: 'utf-8'})
        let config = Object.assign({}, DEFAULT_CONFIG, JSON.parse(result))
        // 老版本存的请求地址（/portal/ 等）已经停了，改回当前默认并写回磁盘，
        // 否则每次启动都拿旧地址请求，表现为接口 404 + 主进程 JSON.parse 崩溃
        const migratedBaseURL = migrateBaseURL(config.baseURL)
        if (migratedBaseURL !== config.baseURL) {
            config.baseURL = migratedBaseURL
            try {
                fs.writeFileSync(path.join(configPath, CONFIG_FILE_NAME), JSON.stringify(config), {encoding: 'utf-8'})
            } catch (err) { // 写回失败不影响本次使用
                console.log('迁移请求地址后写回配置失败', err)
            }
        }
        return config
    } catch (err) {
        return Object.assign({}, DEFAULT_CONFIG)
    }
}

app.on('ready', async () => {
    // list 曾被错误缓存为「https → http」的 301，与服务器「http → https」形成死循环
    try {
        const filter = { urls: ['*://kylebing.cn/*'] }
        session.defaultSession.webRequest.onHeadersReceived(filter, (details, callback) => {
            const headers = details.responseHeaders || {}
            if (details.statusCode >= 300 && details.statusCode < 400 && details.url.startsWith('https://')) {
                const locationKey = Object.keys(headers).find(k => k.toLowerCase() === 'location')
                if (locationKey) {
                    const raw = headers[locationKey]
                    const loc = Array.isArray(raw) ? raw[0] : raw
                    if (typeof loc === 'string' && loc.startsWith('http://')) {
                        const upgraded = 'https://' + loc.slice('http://'.length)
                        headers[locationKey] = Array.isArray(raw) ? [upgraded] : upgraded
                    }
                }
            }
            callback({ responseHeaders: headers })
        })
        await session.defaultSession.clearCache()
    } catch (e) {
        console.log('session cache/redirect guard setup failed', e)
    }

    createMainWindow()
    getDictFileList() // 读取目录中的所有码表文件
    createMenu() // 创建菜单

    // Register a 'CommandOrControl+i' shortcut listener.
    const ret = globalShortcut.register('CommandOrControl+Shift+Alt+I', () => {
        console.log('ctrl + shift + alt + i is pressed')
        mainWindow.show()
    })

    // FOR YG777
    // Register a shortcut listener.
    // const retF3 = globalShortcut.register('F3', () => {
    //     console.log('key F3 is pressed')
    //     mainWindow.show()
    // })

    // // Register a shortcut listener.
    const retF9 = globalShortcut.register('F9', () => {
        console.log('key F9 is pressed')
        mainWindow.show()
    })

    if (!ret) {
        console.log('registration failed')
    }

    // Check whether a shortcut is registered.
    console.log(globalShortcut.isRegistered('CommandOrControl+Shift+Alt+I'))

})


app.on('will-quit', () => {
    // Unregister a shortcut.
    globalShortcut.unregister('CommandOrControl+Shift+Alt+I')

    // Unregister all shortcuts.
    globalShortcut.unregisterAll()
})

app.on('window-all-closed', function () {
    // if (process.platform !== 'darwin') app.quit()
    app.quit()
})

app.on('activate', function () {
    if (mainWindow === null) {
        createMainWindow()
    }
})

// 读取文件 从配置文件目录
function readFileFromConfigDir(fileName, responseWindow) {
    let rimeHomeDir = getRimeConfigDir()
    let filePath = path.join(rimeHomeDir, fileName)
    fs.readFile(filePath, {encoding: 'utf-8'}, (err, res) => {
        if (err) {
            console.log(err)
        } else {
            if (responseWindow) {
                responseWindow.send('showFileContent', fileName, filePath, res)
            } else {
                mainWindow.webContents.send('showFileContent', fileName, filePath, res)
            }
        }
    })
}


// 匹配文件名，返回对应文件的名字
function getLabelNameFromFileName(fileName) {
    let map = [
        {name: 'iOS仓', path: 'wubi86_jidian_user_hamster.dict.yaml'},
        {name: '❤ 用户词库', path: 'wubi86_jidian_user.dict.yaml'},
        {name: '分类词库', path: 'wubi86_jidian_extra.dict.yaml'},
        {name: '极点主表', path: 'wubi86_jidian.dict.yaml'},
        {name: 'pīnyīn 词库', path: 'pinyin_simp.dict.yaml'},
        {name: '英文', path: 'wubi86_jidian_english.dict.yaml'},
        {name: '扩展-行政区域', path: 'wubi86_jidian_extra_district.dict.yaml'},

        // 测试词库
        {name: '测试 - 主表 ⛳', path: 'test_main.dict.yaml'},
        {name: '测试 - 分组 ⛳', path: 'test_group.dict.yaml'},
        {name: '测试 - 普通 ⛳', path: 'test.dict.yaml'},
    ]
    let matchedPath = map.filter(item => item.path === fileName)
    // 返回匹配的名字，或者返回原文件名
    return matchedPath.length > 0 ? matchedPath[0].name : fileName.substring(0, fileName.indexOf('.dict.yaml'))
}


// 创建 menu
function createMenu() {
    let menuStructure = [
        {
            label: '配置',
            submenu: [
                {
                    label: '配置',
                    click() {
                        createConfigWindow()
                    }
                },
                {
                    label: '刷新', // 刷新页面
                    click() {
                        refreshWindows()
                    }
                },
                {
                    label: '打开调试窗口',
                    click(menuItem, targetWindow) {
                        targetWindow.openDevTools()
                    }
                },
                {
                    label: '关闭调试窗口',
                    click(menuItem, targetWindow) {
                        targetWindow.closeDevTools()
                    }
                },
            ]
        },
        {
            label: '编辑',
            role: 'editMenu'
        },
        {
            label: '文件夹',
            submenu: [
                {
                    label: '打开 Rime 配置文件夹', click() {
                        shell.openPath(getRimeConfigDir())
                    }
                },
                {
                    label: '打开 Rime 程序文件夹', click() {
                        shell.openPath(getRimeExecDir())
                    }
                },
                {
                    label: '打开工具配置文件夹', click() {
                        let configDir = path.join(os.homedir(), CONFIG_FILE_PATH)
                        shell.openPath(configDir)
                    }
                },
            ]
        },
        {
            label: '码表处理工具',
            submenu: [
                {
                    label: '码表处理工具',
                    click() {
                        showToolWindow()
                    }
                },
            ]
        },
        {
            label: '关于',
            submenu: [
                {label: '最小化', role: 'minimize'},
                {label: '关于', role: 'about'},
                {type: 'separator'},
                {label: '退出', role: 'quit'},
            ]
        },
    ]
    if (IS_IN_DEVELOP) {
        /*        menuStructure.push(

                )*/
    }
    let menu = Menu.buildFromTemplate(menuStructure)
    Menu.setApplicationMenu(menu)
}

// 刷新所有窗口内容
function refreshWindows() {
    if (mainWindow) mainWindow.reload()
    if (configWindow) configWindow.reload()
    if (toolWindow) toolWindow.reload()
}

// 读取配置目录中的所有码表文件
function getDictFileList() {
    let rimeFolderPath = getRimeConfigDir()
    fs.readdir(rimeFolderPath, (err, filePaths) => {
        if (err) {
            console.log(err)
        } else {
            let filesMenu = []
            // 筛选 .yaml 文件
            let yamlFileList = filePaths.filter(item => item.indexOf('.dict.yaml') > 0)
            // 匹配获取上面提前定义的文件名
            fileList = yamlFileList.map(item => {
                return {
                    name: getLabelNameFromFileName(item),
                    path: item
                }
            })
            // 排序路径
            fileList.sort((a, b) => a.name > b.name ? 1 : -1)
        }
    })
}

// 同步刷新码表文件列表（搜索同编码时兜底）
function refreshDictFileListSync() {
    try {
        const rimeFolderPath = getRimeConfigDir()
        const filePaths = fs.readdirSync(rimeFolderPath)
        fileList = filePaths
            .filter(item => item.indexOf('.dict.yaml') > 0)
            .map(item => ({
                name: getLabelNameFromFileName(item),
                path: item
            }))
            .sort((a, b) => a.name > b.name ? 1 : -1)
    } catch (err) {
        console.log(err)
    }
}

// 在所有可解析（含 ... 头部分隔）的词库中搜索指定编码
async function searchSameCodeInAllDicts(code) {
    if (!code) {
        return []
    }
    if (!fileList || fileList.length === 0) {
        refreshDictFileListSync()
    }
    const results = []
    const rimeDir = getRimeConfigDir()
    const needle = '\t' + code
    const needleLen = needle.length
    for (const file of fileList) {
        const filePath = path.join(rimeDir, file.path)
        let content
        try {
            content = await fs.promises.readFile(filePath, { encoding: 'utf-8' })
        } catch (e) {
            continue
        }
        if (!content) {
            continue
        }
        const headerEnd = content.indexOf('...')
        if (headerEnd < 0) {
            continue // 无法解析，跳过
        }
        const len = content.length
        let searchPos = headerEnd + 3
        while (searchPos < len) {
            const idx = content.indexOf(needle, searchPos)
            if (idx < 0) {
                break
            }
            const afterCode = idx + needleLen
            const nextChar = afterCode < len ? content.charCodeAt(afterCode) : -1
            if (nextChar !== -1 && nextChar !== 9 && nextChar !== 10 && nextChar !== 13) {
                searchPos = afterCode
                continue
            }
            const prevNl = content.lastIndexOf('\n', idx - 1)
            const lineStart = prevNl < headerEnd + 3 ? headerEnd + 3 : prevNl + 1
            // 确保命中位置是该行第一个 Tab 之后的编码列
            if (content.indexOf('\t', lineStart) !== idx) {
                searchPos = afterCode
                continue
            }
            let lineEnd = content.indexOf('\n', afterCode)
            if (lineEnd < 0) lineEnd = len
            const nextSearchPos = lineEnd + 1
            if (lineEnd > lineStart && content.charCodeAt(lineEnd - 1) === 13) {
                lineEnd--
            }
            let priority = ''
            let note = ''
            if (nextChar === 9 && afterCode + 1 <= lineEnd) {
                const t3 = content.indexOf('\t', afterCode + 1)
                if (t3 < 0 || t3 >= lineEnd) {
                    priority = content.slice(afterCode + 1, lineEnd)
                } else {
                    priority = content.slice(afterCode + 1, t3)
                    const t4 = content.indexOf('\t', t3 + 1)
                    note = (t4 < 0 || t4 >= lineEnd)
                        ? content.slice(t3 + 1, lineEnd)
                        : content.slice(t3 + 1, t4)
                }
            }
            results.push({
                id: `${file.path}:${lineStart}`,
                word: content.slice(lineStart, idx),
                code,
                priority,
                note,
                origin: file.name,
                fileName: file.path,
            })
            searchPos = nextSearchPos
        }
    }
    return results
}

// 部署 Rime
function applyRime() {
    const config = readConfigFile()
    const rimeBinDir = getRimeExecDir(config && config.rimeExecDir)
    if (!rimeBinDir) {
        const message = '未找到 WeaselDeployer.exe，请在设置中指定输入法程序目录'
        console.log(message)
        return { success: false, message }
    }

    switch (os.platform()) {
        case 'darwin': {
            const squirrelPath = path.join(rimeBinDir, 'Squirrel')
            exec(`"${squirrelPath}" --reload`, error => {
                if (error) {
                    console.log(error)
                }
            })
            return { success: true, message: '已触发部署', execDir: rimeBinDir }
        }
        case 'win32': {
            const execFilePath = path.join(rimeBinDir, WEASEL_DEPLOYER)
            console.log(execFilePath)
            exec(`"${execFilePath}" /deploy`, err => {
                if (err) {
                    console.log(err)
                }
            })
            return { success: true, message: '已触发部署', execDir: rimeBinDir }
        }
        default:
            return { success: false, message: '当前系统不支持自动部署' }
    }
}

// 根据系统返回 rime 配置路径
function getRimeConfigDir() {
    let userHome = os.homedir()
    let config = readConfigFile()
    if (!config.rimeHomeDir) { // 没有设置配置文件目录时
        switch (os.platform()) {
            case 'aix':
                break
            case 'darwin':
                return path.join(userHome + '/Library/Rime') // macOS
            case 'freebsd':
                break
            case 'linux':
                return path.join(userHome + '/.config/ibus/rime/')
            case 'openbsd':
                break
            case 'sunos':
                break
            case 'win32':
                return path.join(userHome + '/AppData/Roaming/Rime') // windows
        }
    } else {
        return config.rimeHomeDir
    }
}

function getAppConfigDir() {
    return path.join(os.homedir(), CONFIG_FILE_PATH)
}

// 返回 Rime 可执行文件夹
function getRimeExecDir(configRimeExecDir) {
    const config = readConfigFile()
    const configuredDir = configRimeExecDir !== undefined
        ? configRimeExecDir
        : (config && config.rimeExecDir) || ''
    return resolveRimeExecDir(os.platform(), configuredDir)
}

