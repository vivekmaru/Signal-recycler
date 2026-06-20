const url = "/proxy/@malicious.com";
const tail = url.replace(/^\/proxy/, "");
console.log(tail);
