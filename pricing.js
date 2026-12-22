function roundMoney(value){
    const number = Number(value);
    if(!Number.isFinite(number)){
        return 0;
    }
    return Number(number.toFixed(2));
}

function calculatePrice(price,gstRate,priceIncludesGst=true){
    const inclusivePrice = roundMoney(price);
    const rate = roundMoney(gstRate);

    if(!Number.isFinite(inclusivePrice) || inclusivePrice < 0 ||
       !Number.isFinite(rate) || rate < 0){
        throw new Error("Invalid price or GST");
    }

    if(priceIncludesGst){
        if(rate === 0){
            return {
                inclusivePrice,
                taxableValue:inclusivePrice,
                gstAmount:0
            };
        }
        const taxableValue = roundMoney(inclusivePrice / (1 + rate / 100));
        return {
            inclusivePrice,
            taxableValue,
            gstAmount:roundMoney(inclusivePrice - taxableValue)
        };
    }

    const taxableValue = inclusivePrice;
    return {
        inclusivePrice:roundMoney(taxableValue + taxableValue * rate / 100),
        taxableValue,
        gstAmount:roundMoney(taxableValue * rate / 100)
    };
}

function calculateLine(price,gstRate,quantity,discount=0,priceIncludesGst=true){
    const normalizedQuantity = Number(quantity);
    const normalizedDiscount = roundMoney(discount);
    const values = calculatePrice(price,gstRate,priceIncludesGst);

    if(!Number.isInteger(normalizedQuantity) || normalizedQuantity <= 0){
        throw new Error("Invalid quantity");
    }
    if(!Number.isFinite(normalizedDiscount) || normalizedDiscount < 0){
        throw new Error("Invalid discount");
    }

    const taxableValue = roundMoney(values.taxableValue * normalizedQuantity);
    const gstAmount = roundMoney(values.gstAmount * normalizedQuantity);
    const lineTotalBeforeDiscount = roundMoney(
        priceIncludesGst
            ? values.inclusivePrice * normalizedQuantity
            : taxableValue + gstAmount
    );

    if(normalizedDiscount > lineTotalBeforeDiscount){
        throw new Error("Invalid discount");
    }

    return {
        taxableValue,
        gstAmount,
        discount:normalizedDiscount,
        lineTotal:roundMoney(lineTotalBeforeDiscount - normalizedDiscount)
    };
}

module.exports = {
    roundMoney,
    calculatePrice,
    calculateLine
};
