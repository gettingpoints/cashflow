/* 網站設定。這個檔案是公開的：只能放「登入設定」和「試算表 ID」，不可以放密碼、金鑰或任何金額。 */
window.CASHFLOW_CONFIG = {
  // Google Cloud 建立的「OAuth 用戶端 ID」（結尾是 .apps.googleusercontent.com）
  CLIENT_ID: '354053121068-6aucboh89e3j1feub79q41ls87mh1cma.apps.googleusercontent.com',
  // 公司網域：登入時會優先帶出這個網域的帳號
  DOMAIN: 'gettingpoints.com',
  // 公司清單：網頁上方的切換順序；第一家為預設
  COMPANIES: [
    { key: 'dedian', name: '德典', id: '16ExDsBFYTZWN8vhXkdQa4LPDIbZVNHE-Uom0xN5vOR0' },
    { key: 'deang',  name: '德昂', id: '1OxS00WPK1UNALhLAneqBMW3aepYjAQIEVLtX4u4gK2c' }
  ]
};
