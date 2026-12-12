

const pkg = require('../package.json');
const nodeFetch = require("node-fetch");
const convert = require('xml-js');
let url = pkg.user ? `${pkg.url}/${pkg.user}` : pkg.url

// Normalize the base URL: strip a trailing slash so joined paths never
// produce a double slash (e.g. ".../launcher//config").
url = url.replace(/\/+$/, '');

let config = `${url}/config`;
let articles = `${url}/articles`;

class Config {
    GetConfig() {
        return new Promise((resolve, reject) => {
            nodeFetch(config).then(async config => {
                if (config.status === 200) return resolve(config.json());
                else return reject({ error: { code: config.statusText, message: 'server not accessible' } });
            }).catch(error => {
                return reject({ error });
            })
        })
    }

    async getInstanceList() {
        let urlInstance = `${url.replace(/\/+$/, '')}/instances`
        let response = await nodeFetch(urlInstance).catch(err => { throw { error: err } })

        if (!response || response.status !== 200) {
            throw { error: { code: response?.statusText || 'error', message: 'Instances server not accessible' } }
        }

        let instances
        try {
            instances = await response.json()
        } catch (err) {
            throw { error: err }
        }

        let instancesList = []
        if (Array.isArray(instances)) {
            for (let item of instances) {
                if (item && typeof item === 'object') {
                    instancesList.push({ ...item, name: item.name || item.id })
                }
            }
        } else if (instances && typeof instances === 'object') {
            for (let [name, data] of Object.entries(instances)) {
                if (data && typeof data === 'object') {
                    instancesList.push({ ...data, name: data.name || name })
                }
            }
        }

        return instancesList
    }

    async getNews(config) {
        if (config.rss) {
            return new Promise((resolve, reject) => {
                nodeFetch(config.rss).then(async config => {
                    if (config.status === 200) {
                        let news = [];
                        let response = await config.text()
                        response = (JSON.parse(convert.xml2json(response, { compact: true })))?.rss?.channel?.item;

                        if (!Array.isArray(response)) response = [response];
                        for (let item of response) {
                            news.push({
                                title: item.title._text,
                                content: item['content:encoded']._text,
                                author: item['dc:creator']._text,
                                publish_date: item.pubDate._text
                            })
                        }
                        return resolve(news);
                    }
                    else return reject({ error: { code: config.statusText, message: 'server not accessible' } });
                }).catch(error => reject({ error }))
            })
        } else {
            return new Promise((resolve, reject) => {
                nodeFetch(articles).then(async config => {
                    if (config.status === 200) return resolve(config.json());
                    else return reject({ error: { code: config.statusText, message: 'server not accessible' } });
                }).catch(error => {
                    return reject({ error });
                })
            })
        }
    }
}

export default new Config;